-- Shared skills (src/skills.ts): the files a user put behind a link, readable by anyone who has
-- it. "files" is JSON with each file's base64. Deleted when taken back or with the account.
CREATE TABLE "skill_share" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "files" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL
);
CREATE INDEX "skill_share_user" ON "skill_share" ("userId");
