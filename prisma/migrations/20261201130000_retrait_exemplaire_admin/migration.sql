-- Seul le nouveau code crée ces notifications. Avant un retour arrière du code,
-- supprimer les notifications TEAM_CARD_REMOVED pour les anciens lecteurs.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'TEAM_CARD_REMOVED';
