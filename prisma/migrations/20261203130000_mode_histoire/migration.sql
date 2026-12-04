-- Mode histoire 旅 : mondes (image de fond + points reliés par un tracé), casting original, progression des
-- joueurs, combats d'un point (Battle.mode = STORY). Uniquement additive : la version en ligne pendant le
-- déploiement ignore les nouvelles tables, colonnes et valeurs d'enum (aucune n'est utilisée ici).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';


-- CreateEnum
CREATE TYPE "StoryNodeKind" AS ENUM ('COMBAT', 'ELITE', 'BOSS', 'DIALOGUE', 'CINEMATIC', 'CHEST');

-- CreateEnum
CREATE TYPE "StoryCharacterRole" AS ENUM ('GUIDE', 'ANTAGONIST', 'RIVAL', 'OTHER');

-- AlterEnum
ALTER TYPE "CoinReason" ADD VALUE 'STORY';

-- AlterEnum
ALTER TYPE "BattleMode" ADD VALUE 'STORY';

-- AlterTable
ALTER TABLE "Battle" ADD COLUMN     "botMistakePct" INTEGER,
ADD COLUMN     "storyNodeId" TEXT;

-- CreateTable
CREATE TABLE "StoryCharacter" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "role" "StoryCharacterRole" NOT NULL DEFAULT 'OTHER',
    "portraitUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryCharacter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryWorld" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "lore" JSONB NOT NULL,
    "theme" TEXT NOT NULL DEFAULT '',
    "backgroundUrl" TEXT,
    "imageWidth" INTEGER NOT NULL DEFAULT 2048,
    "imageHeight" INTEGER NOT NULL DEFAULT 1152,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "enemyUniverseIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enemyMinRarity" TEXT,
    "enemyMaxRarity" TEXT,
    "botMistakePct" INTEGER,
    "rewardZeni" INTEGER NOT NULL DEFAULT 0,
    "rewardBoosterTypeId" TEXT,
    "rewardBoosters" INTEGER NOT NULL DEFAULT 0,
    "rewardLotId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryWorld_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryNode" (
    "id" TEXT NOT NULL,
    "worldId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" "StoryNodeKind" NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "depth" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "title" JSONB NOT NULL,
    "content" JSONB NOT NULL DEFAULT '{}',
    "exclusive" BOOLEAN NOT NULL DEFAULT false,
    "enemyUniverseIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enemyMaxRarity" TEXT,
    "bossCardIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rewardZeni" INTEGER NOT NULL DEFAULT 0,
    "rewardBoosterTypeId" TEXT,
    "rewardBoosters" INTEGER NOT NULL DEFAULT 0,
    "rewardLotId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryEdge" (
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "waypoints" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "StoryEdge_pkey" PRIMARY KEY ("fromId","toId")
);

-- CreateTable
CREATE TABLE "StoryProgress" (
    "userId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoryProgress_pkey" PRIMARY KEY ("userId","nodeId")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoryCharacter_key_key" ON "StoryCharacter"("key");

-- CreateIndex
CREATE UNIQUE INDEX "StoryWorld_slug_key" ON "StoryWorld"("slug");

-- CreateIndex
CREATE INDEX "StoryWorld_active_sortOrder_idx" ON "StoryWorld"("active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "StoryNode_worldId_key_key" ON "StoryNode"("worldId", "key");

-- CreateIndex
CREATE INDEX "StoryEdge_toId_idx" ON "StoryEdge"("toId");

-- CreateIndex
CREATE INDEX "StoryProgress_nodeId_idx" ON "StoryProgress"("nodeId");

-- AddForeignKey
ALTER TABLE "Battle" ADD CONSTRAINT "Battle_storyNodeId_fkey" FOREIGN KEY ("storyNodeId") REFERENCES "StoryNode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryNode" ADD CONSTRAINT "StoryNode_worldId_fkey" FOREIGN KEY ("worldId") REFERENCES "StoryWorld"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryEdge" ADD CONSTRAINT "StoryEdge_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "StoryNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryEdge" ADD CONSTRAINT "StoryEdge_toId_fkey" FOREIGN KEY ("toId") REFERENCES "StoryNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryProgress" ADD CONSTRAINT "StoryProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryProgress" ADD CONSTRAINT "StoryProgress_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "StoryNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Précision du bot (pourcentage d'erreurs) d'un monde ou d'une partie de l'histoire
ALTER TABLE "StoryWorld" ADD CONSTRAINT "StoryWorld_botMistakePct_check" CHECK ("botMistakePct" IS NULL OR "botMistakePct" BETWEEN 0 AND 100);
ALTER TABLE "Battle" ADD CONSTRAINT "Battle_botMistakePct_check" CHECK ("botMistakePct" IS NULL OR "botMistakePct" BETWEEN 0 AND 100);
-- Récompenses : jamais négatives
ALTER TABLE "StoryWorld" ADD CONSTRAINT "StoryWorld_reward_check" CHECK ("rewardZeni" >= 0 AND "rewardBoosters" >= 0);
ALTER TABLE "StoryNode" ADD CONSTRAINT "StoryNode_reward_check" CHECK ("rewardZeni" >= 0 AND "rewardBoosters" >= 0);

COMMIT;
