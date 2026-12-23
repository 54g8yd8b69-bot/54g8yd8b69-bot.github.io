-- already applied to the task-card D1 database; kept for reference
CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY, v TEXT);   -- token, vapid_pub, vapid_priv, digest_last, ai_day (YYYY-MM-DD:n, AI calls today)
CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subs(endpoint TEXT PRIMARY KEY, keys TEXT NOT NULL, label TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sent(key TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS platforms(dir TEXT, date TEXT, kind TEXT, std TEXT, dest TEXT, plat TEXT NOT NULL, PRIMARY KEY(dir,date,std,dest)); -- made by src/trains.js itself: confirmed platform per train per day
