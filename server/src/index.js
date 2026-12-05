import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import { Server } from 'socket.io';

import {
  initStore, getGame as loadGame, gameExists, persist, cacheGame,
  recordPlayer, listPlayers, saveFinishedGame,
} from './store.js';
import * as engine from './game.js';
import { initDictionary, lookup, lookupMany, addHouseWord, lexiconSize } from './dictionary.js';
import { LEVELS, chooseMove } from './ai.js';

// Every read of a game goes through the migration, so older games rescued from
// Redis pick up fields added since they were created.
const getGame = async (code) => {
  const state = await loadGame(code);
  return state ? engine.migrate(state) : null;
};

const PORT = process.env.PORT || 9970;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../../web/dist');

const app = express();
// Only our own site may call the API from a browser (CORS_ORIGIN, e.g. https://scrabble.engineer.blue).
// Unset = same-origin only.
const ORIGIN = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : false;
app.use(cors({ origin: ORIGIN }));
app.use(express.json({ limit: '16kb' }));

const api = express.Router();

api.get('/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

// Create a fresh game with a random 4-digit room code.
api.post('/games', async (req, res) => {
  let code;
  for (let i = 0; i < 20; i++) {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    if (!(await gameExists(candidate))) { code = candidate; break; }
  }
  if (!code) return res.status(503).json({ error: 'Could not allocate a room code.' });
  const state = engine.createGame(code);
  await persist(state);
  res.json({ code });
});

api.get('/games/:code', async (req, res) => {
  const exists = await gameExists(req.params.code);
  res.json({ exists });
});

// Seats in a room, so a player can resume their seat from another phone.
api.get('/games/:code/seats', async (req, res) => {
  const state = await getGame(req.params.code);
  if (!state) return res.json({ exists: false, seats: [] });
  res.json({
    exists: true,
    status: state.status,
    seats: state.players.map((p) => ({ id: p.id, name: p.name, score: p.score, connected: p.connected })),
  });
});

api.get('/players', async (req, res) => res.json({ players: await listPlayers() }));

// What the UI needs to render the lobby options, kept in one place so the
// server stays the single source of truth for bot levels.
api.get('/config', (req, res) => res.json({
  levels: Object.entries(LEVELS).map(([key, l]) => ({ key, label: l.label, blurb: l.blurb })),
  defaults: engine.DEFAULT_SETTINGS,
  lexicon: lexiconSize(),
}));

// Offline word lookup — the learning tool. Local files + Mongo, no third party.
api.get('/define/:word', async (req, res) => {
  try {
    res.json(await lookup(req.params.word));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Several words at once, for showing definitions of a whole move.
api.post('/define', async (req, res) => {
  const words = Array.isArray(req.body?.words) ? req.body.words.slice(0, 12) : [];
  try {
    res.json({ words: await lookupMany(words) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Accept a word the household has agreed on, even though the lexicon rejects it.
api.post('/house-words', (req, res) => {
  try {
    res.json(addHouseWord(req.body?.word));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.use('/api', api);

// Serve the built Vue app (so one process can serve everything behind Apache).
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^(?!\/api|\/socket\.io).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ORIGIN }, maxHttpBufferSize: 64 * 1024 });

async function broadcastState(code) {
  const state = await getGame(code);
  if (!state) return;
  const sockets = await io.in(code).fetchSockets();
  for (const s of sockets) {
    s.emit('state', engine.viewFor(state, s.data.playerId || null));
  }
}

// Save a finished game once, persist, push to everyone, then let any computer
// player whose turn it now is take it.
async function settle(code, state) {
  if (state.status === 'ended' && !state._saved) {
    state._saved = true;
    await saveFinishedGame(state);
  }
  await persist(state);
  await broadcastState(code);
  scheduleBot(code, state);
}

// Wrap an engine action: load state, run it, persist, broadcast, ack.
function action(socket, fn) {
  return async (payload = {}, ack) => {
    try {
      const code = socket.data.code;
      const state = await getGame(code);
      if (!state) throw new Error('Game not found.');
      const result = (await fn(state, payload)) || {};
      await settle(code, state);
      if (typeof ack === 'function') ack({ ok: true, ...result });
    } catch (err) {
      // Structured errors (an invalid word in warn mode) carry what the client
      // needs to offer "play it anyway?" instead of just a message.
      if (typeof ack === 'function') {
        ack({ ok: false, error: err.message, code: err.code || null, invalid: err.invalid || null });
      }
    }
  };
}

// ------------------------------------------------------------ bot players ---

const botTimers = new Map(); // code -> timeout, so a bot is only queued once

// If the player to move is a computer, take its turn after a short pause — an
// instant reply feels wrong across the table.
function scheduleBot(code, state) {
  if (botTimers.has(code)) return;
  // Games with no computer player (the usual case) never arm a timer.
  if (state) {
    if (state.status !== 'playing') return;
    const up = state.players.find((p) => p.id === engine.currentPlayerId(state));
    if (!up?.bot) return;
  }
  const timer = setTimeout(() => {
    botTimers.delete(code);
    playBotTurn(code).catch((err) => console.error('[bot]', err.message));
  }, 1200 + Math.floor(Math.random() * 1600));
  botTimers.set(code, timer);
}

async function playBotTurn(code) {
  const state = await getGame(code);
  if (!state || state.status !== 'playing') return;
  const playerId = engine.currentPlayerId(state);
  const player = state.players.find((p) => p.id === playerId);
  if (!player?.bot) return;

  const rack = [...(state.racks[playerId] || [])];
  const move = chooseMove(state.board, rack, player.level);

  try {
    if (move) {
      engine.recallAll(state, playerId);
      const spare = [...(state.racks[playerId] || [])];
      for (const p of move.placements) {
        const i = spare.findIndex((t) => (p.blank ? t.blank : !t.blank && t.letter === p.letter));
        if (i === -1) throw new Error(`bot lost track of tile ${p.letter}`);
        const [tile] = spare.splice(i, 1);
        engine.placeTile(state, playerId, tile.id, p.r, p.c, p.blank ? p.letter : undefined);
      }
      engine.commitTurn(state, playerId, { confirm: true });
    } else if (state.bag.length >= 7) {
      // Nothing playable — trade the whole rack in and try again next time.
      engine.exchangeTiles(state, playerId, (state.racks[playerId] || []).map((t) => t.id));
    } else {
      engine.passTurn(state, playerId);
    }
  } catch (err) {
    // Never let a bot wedge the game: drop whatever it was doing and pass.
    console.error('[bot] falling back to a pass:', err.message);
    try {
      engine.recallAll(state, playerId);
      engine.passTurn(state, playerId);
    } catch (passErr) {
      console.error('[bot] could not pass either:', passErr.message);
      return;
    }
  }

  await settle(code, state);
}

io.on('connection', (socket) => {
  socket.on('join', async ({ code, role, name, playerId } = {}, ack) => {
    try {
      code = String(code || '').trim();
      const state = await getGame(code);
      if (!state) throw new Error('No game with that room code.');

      if (role === 'player') {
        let pid = playerId;
        const existing = pid && state.players.find((p) => p.id === pid);
        if (existing) {
          existing.connected = true;
          if (name) existing.name = String(name).trim().slice(0, 20);
        } else {
          pid = engine.addPlayer(state, name || 'Player');
        }
        socket.data.playerId = pid;
        playerId = pid;
        if (name) await recordPlayer(String(name).trim().slice(0, 20) || 'Player');
        cacheGame(state);
        await persist(state);
      } else {
        socket.data.playerId = null; // tablet / board view
      }

      socket.data.code = code;
      socket.data.role = role;
      socket.join(code);

      if (typeof ack === 'function') {
        ack({ ok: true, playerId: socket.data.playerId, state: engine.viewFor(state, socket.data.playerId) });
      }
      await broadcastState(code);
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  const pid = () => socket.data.playerId;

  socket.on('start', action(socket, (s) => engine.startGame(s)));
  socket.on('place', action(socket, (s, p) => engine.placeTile(s, pid(), p.tileId, p.r, p.c, p.blank)));
  socket.on('recall', action(socket, (s, p) => engine.recallTile(s, pid(), p.r, p.c)));
  socket.on('recallAll', action(socket, (s) => engine.recallAll(s, pid())));
  socket.on('reorder', action(socket, (s, p) => engine.reorderRack(s, pid(), p.orderIds || [])));
  socket.on('shuffle', action(socket, (s) => engine.shuffleRack(s, pid())));
  socket.on('commit', action(socket, (s, p) => engine.commitTurn(s, pid(), { confirm: Boolean(p.confirm) })));
  socket.on('pass', action(socket, (s) => engine.passTurn(s, pid())));
  socket.on('exchange', action(socket, (s, p) => engine.exchangeTiles(s, pid(), p.tileIds || [])));
  socket.on('end', action(socket, (s) => engine.endGame(s)));
  socket.on('undo', action(socket, (s) => engine.undoLastMove(s)));

  // Computer players, room settings and the dictionary features.
  socket.on('addBot', action(socket, (s, p) => {
    const id = engine.addBot(s, { level: p.level, name: p.name });
    return { playerId: id };
  }));
  socket.on('removePlayer', action(socket, (s, p) => engine.removePlayer(s, p.playerId)));
  socket.on('settings', action(socket, (s, p) => engine.updateSettings(s, p.settings || {})));
  socket.on('challenge', action(socket, (s) => engine.challengeLastMove(s, pid())));
  socket.on('hint', action(socket, (s) => engine.getHint(s, pid())));

  socket.on('disconnect', async () => {
    const { code, playerId } = socket.data;
    if (!code) return;
    const state = await getGame(code);
    if (!state) return;
    const p = state.players.find((x) => x.id === playerId);
    if (p) p.connected = false;
    await persist(state);
    await broadcastState(code);
  });
});

initStore()
  .then(() => initDictionary())
  .then(() => server.listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`[scrabble] listening on ${process.env.HOST || '127.0.0.1'}:${PORT}`)))
  .catch((err) => { console.error('Failed to start:', err); process.exit(1); });
