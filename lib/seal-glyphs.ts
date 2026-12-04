// Kanji tracés en Yuji Syuku (sceaux, emblèmes, logo). La police est réduite
// à ces seuls caractères par scripts/subset-seal-font.mts : ajoute ici tout
// nouveau kanji de sceau, puis relance `npm run fonts:subset`.
export const SEAL_GLYPHS = [
  "並良稀秀金神異煌漫彩闇霊映聖卵", // raretés (dont AR, Gold, MR, VR, BR, Esprit, Kinema, Noël 聖 et Pâques 卵 ; le 極 de XR et le 魔 d'Halloween sont plus bas)
  "気楽", // logo
  "新", // nouvelle carte
  "銭", // Zeni
  "力気", // stats
  "夜和紙墨朱藍", // thèmes et couleurs
  "一二三四五六七八九十百入枚", // contenance des sachets
  "福小重稀秀金神少青花麗異球機怖恋魔宙日笑心音姫侍主悪脇祝昔千新季星匠紙天滅皇", // emblèmes des boosters (dont sachets scellés et Impérial)
  "開封定番形稀少読者類人物時代特別", // titres de la page et des familles
  "選無料催事袋", // panneau, prix, composition du jūbako
  "管理", // administration
  "蒐集飾札公友秘願売", // collection, vitrine, fiche carte, confidentialité, souhaits, ventes
  "贈報", // cadeaux, notifications
  "任務商店招待済訪週", // missions, boutique, parrainage, réclamé, objectifs
  "戦対勝負引技気記法封", // combat : titres, victoire, défaite, nul, technique, orbes, historique, règles, sceau
  "挑発結界疾風毒反撃遺言復活", // passifs du combat
  "一閃貫通乱舞癒守護鼓封印", // techniques du combat
  "会心滅", // coup critique, carte hors combat
  "攻終破再闘奥", // tablettes d'action (dont 奥 de l'ulti), sceau 撃破, rejouer, kakejiku du dōjō
  "灯の道場月下竹林本鳥居雨庭嵐守閣火祭り高原", // noms des arènes (lib/battle/arenas.ts)
  "ドンゴォ", // onomatopées des impact frames
  "銅銀翠精覇極番付季", // emblèmes des rangs du classé, classement, saison
  "賭表裏", // casino : emblème, faces de la pièce (表 face, 裏 pile)
  "遠征出発成功大失敗済封可宿中止", // expéditions : titre, départ, issues, faite, rapport scellé, condition, relais, abandon
  "転生位継版巻之灰奉納初摺炎眠", // prestige : renaissance, rang, héritage, gravure, rouleaux, cendres, consécration, premier tirage, cadre flamme, carte dormante
  "越", // import Kyara
  "確定", // sceau « garanti » des boosters garantis
  "実績市縁段旅歳", // succès : titre de la page et sceaux des catégories (marché, liens, classé, voyages, ancienneté)
  "禁", // écran « Accès bloqué » d'un réseau banni (lib/anticheat/network.ts)
  "工房登録探速声送私競", // titres de section : atelier, inscription, recherche d'amis, gros tirages, avis, échanges envoyés, données, enchères
  "換", // échanges : marché, amis, notifications
  "使先認募", // badges du profil (Ambassadeur, Pionnier, Vérifié, Recruteur) ; 使 aussi sur le pack et l'admin des ambassadeurs
  "漆螺桜雲波紅鳳", // cadres d'avatar (lib/profile/frames.ts)
  "屏床絵", // décors des vitrines (lib/showcase/theme-registry.ts) ; 絵 aussi sur les légendes du parrainage
  "壱信系迷階孫決", // parrainage : premier légende, part « confiance », arbre des liens, lien inconnu, suivi de l'admin (palier, grand-parrainage, décision)
  "横綱関末吉籤", // Ennichi : titres du banzuke, sorts et tickets de l'omikuji
  "唯", // sceau des éditions 1/1 (lib/prestige/printing.ts)
  "注望香話消全年約菓宝賞謝今近推", // alerte, souhaits, encens, chat, album complet, Wrapped, CGU, cookies, sanctuaire, saison, accueil, emblème d'un Focus
  "絵片完", // fresques : sceau, fragment, tampon « complète »
  "友達蔵持ち相刻誉", // page Amis (友達), inventaire de l'accueil (蔵, 持ち物), règles du marché (相場 ; facteurs : gravure 刻, prestige 誉)
  "愛夢魂勇誠義絆運幸静武忍剣龍虎鬼狐猫鶴空光水雷雪美王永春", // vitrine libre : kanji des sceaux posés en ornement (SEAL_ORNAMENT_KANJI, les autres sont plus haut)
].join("");
