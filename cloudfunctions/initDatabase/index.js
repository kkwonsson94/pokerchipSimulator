const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();

const COLLECTIONS = [
  "rooms",
  "players",
  "join_requests",
  "score_logs",
  "action_logs",
  "settlements",
];

async function createCollection(name) {
  try {
    await db.createCollection(name);
    return { name, created: true };
  } catch (err) {
    if (String(err.errMsg || err.message || "").includes("already exists")) {
      return { name, created: false, existed: true };
    }
    return { name, created: false, error: err.errMsg || err.message };
  }
}

exports.main = async () => {
  const results = [];
  for (let i = 0; i < COLLECTIONS.length; i += 1) {
    results.push(await createCollection(COLLECTIONS[i]));
  }

  return {
    success: results.every((item) => !item.error),
    collections: results,
  };
};
