module.exports = function database({createClient,LOCAL_DB_URL,ensureDataDir}) {
if (!process.env.TURSO_DATABASE_URL) ensureDataDir();
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || LOCAL_DB_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

  return {db};
};
