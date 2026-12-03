-- Validation de la CHECK des cartes Prestige (20261203120000_prestige_dormantes), à part : dans la migration
-- précédente, la table UserCard reste sous verrou exclusif jusqu'au COMMIT, et la parcourir là bloquerait toutes les
-- lectures et écritures du jeu. VALIDATE ne prend qu'un verrou SHARE UPDATE EXCLUSIVE : le jeu continue de lire et
-- d'écrire pendant le parcours. Les nouvelles lignes sont déjà vérifiées depuis la migration précédente.
ALTER TABLE "UserCard" VALIDATE CONSTRAINT "UserCard_trade_state_check";
