// Persistence layer. Authoritative game state lives in memory (mutated
// synchronously by the engine, so no races). Redis mirrors it so a server
// restart doesn't drop an in-progress game. Mongo keeps players + finished
// games so we can "keep track of who is playing".

import { MongoClient } from 'mongodb';
import Redis from 'ioredis';

const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017';
const MONGO_DB = process.env.MONGO_DB || 'scrabble';
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const TTL_SECONDS = 60 * 60 * 48; // keep a game in Redis for 48h

const redis = new Redis(REDIS_URL, { lazyConnect: false });
redis.on('error', (e) => console.error('[redis]', e.message));

let mongo, db;
export async function initStore() {
  mongo = new MongoClient(MONGO_URL);
  await mongo.connect();
  db = mongo.db(MONGO_DB);
  await db.collection('players').createIndex({ name: 1 }, { unique: true });
  console.log('[store] mongo + redis ready');
}

// Word definitions live in Mongo so the process doesn't carry 25MB of glosses
// in RSS; they're only read when a player actually looks a word up.
export function definitionsCollection() {
  return db ? db.collection('definitions') : null;
}

const games = new Map(); // code -> state (authoritative)

// Games expire from Redis after TTL_SECONDS; drop them from memory too, or every
// game ever created stays in this process until it restarts.
setInterval(async () => {
  for (const code of games.keys()) {
    try {
      if ((await redis.exists(gameKey(code))) !== 1) games.delete(code);
    } catch { /* Redis down: try again next round */ }
  }
}, 60 * 60 * 1000).unref();
const gameKey = (code) => `scrabble:game:${code}`;

export async function getGame(code) {
  if (games.has(code)) return games.get(code);
  const raw = await redis.get(gameKey(code));
  if (!raw) return null;
  const state = JSON.parse(raw);
  games.set(code, state);
  return state;
}

export function cacheGame(state) {
  games.set(state.code, state);
}

export async function persist(state) {
  cacheGame(state);
  await redis.set(gameKey(state.code), JSON.stringify(state), 'EX', TTL_SECONDS);
}

export async function gameExists(code) {
  if (games.has(code)) return true;
  return (await redis.exists(gameKey(code))) === 1;
}

// Track player names so we know who plays across sessions.
export async function recordPlayer(name) {
  if (!db) return;
  await db.collection('players').updateOne(
    { name },
    { $setOnInsert: { name, createdAt: new Date() }, $set: { lastSeen: new Date() }, $inc: { sessions: 1 } },
    { upsert: true },
  );
}

export async function listPlayers() {
  if (!db) return [];
  return db.collection('players').find({}, { projection: { _id: 0 } })
    .sort({ lastSeen: -1 }).limit(50).toArray();
}

export async function saveFinishedGame(state) {
  if (!db) return;
  await db.collection('games').insertOne({
    code: state.code,
    finishedAt: new Date(),
    players: state.players.map((p) => ({ name: p.name, score: p.score })),
    moves: state.history.length,
    winner: [...state.players].sort((a, b) => b.score - a.score)[0]?.name || null,
  });
}
