import { describe, expect, it } from "vitest";
import { adjustedValue, adminUserMutationSchema, adminUsersQuery, MAX_ADMIN_VALUE, parseUserListParams, removalRank, sortToggle } from "./users";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";

const base = { userId: "player-a", reason: "Correction" };

describe("gestion des joueurs : validation", () => {
  it("autorise un solde nul et un total supérieur au plafond d'un mouvement", () => {
    for (const amount of [0, MAX_ADMIN_VALUE]) expect(adminUserMutationSchema.safeParse({ ...base, kind: "coins", mode: "SET", amount }).success).toBe(true);
  });
  it("refuse montants négatifs, flottants, non finis, chaînes et débordements", () => {
    for (const amount of [-1, 1.5, NaN, Infinity, "100", MAX_ADMIN_VALUE + 1]) expect(adminUserMutationSchema.safeParse({ ...base, kind: "coins", mode: "SET", amount }).success).toBe(false);
  });
  it("borne les mouvements et exige une quantité positive", () => {
    for (const kind of ["coins", "booster"]) {
      const extra = kind === "booster" ? { boosterTypeId: "type-a" } : {};
      for (const mode of ["ADD", "REMOVE"]) {
        for (const amount of [0, 100_000_001]) expect(adminUserMutationSchema.safeParse({ ...base, ...extra, kind, mode, amount }).success).toBe(false);
      }
    }
    expect(adminUserMutationSchema.safeParse({ ...base, kind: "card", cardId: "card-a", mode: "ADD", amount: 1001 }).success).toBe(false);
  });
  it("borne les Encens donnés, retirés ou définis", () => {
    const incense = (mode: string, amount: unknown) => adminUserMutationSchema.safeParse({ ...base, kind: "incense", mode, amount, message: "" }).success;
    expect(incense("SET", 0)).toBe(true);
    expect(incense("ADD", 1)).toBe(true);
    expect(incense("REMOVE", 1000)).toBe(true);
    for (const mode of ["ADD", "REMOVE"]) expect(incense(mode, 0)).toBe(false);
    for (const amount of [-1, 1.5, 1001, "3"]) expect(incense("SET", amount)).toBe(false);
  });
  it("borne les sceaux de libération donnés, retirés ou définis", () => {
    const seals = (mode: string, amount: unknown) => adminUserMutationSchema.safeParse({ ...base, kind: "seals", mode, amount }).success;
    expect(seals("SET", 0)).toBe(true);
    expect(seals("ADD", 1)).toBe(true);
    expect(seals("REMOVE", 1000)).toBe(true);
    for (const mode of ["ADD", "REMOVE"]) expect(seals(mode, 0)).toBe(false);
    for (const amount of [-1, 1.5, 1001, "3"]) expect(seals("SET", amount)).toBe(false);
  });
  it("n'accepte que les trois états d'une carte Prestige", () => {
    const state = (tradeState: unknown) => adminUserMutationSchema.safeParse({ ...base, kind: "copyTradeState", userCardId: "copy-a", tradeState }).success;
    for (const tradeState of ["ACTIVE", "DORMANT", "RELEASED"]) expect(state(tradeState)).toBe(true);
    for (const tradeState of ["FREE", "active", null, undefined]) expect(state(tradeState)).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...base, kind: "copyTradeState", userCardId: "copy-a", tradeState: "ACTIVE", heritage: 5 }).success).toBe(false);
  });
  it("n'accepte aucun champ de compte ou de sécurité injecté", () => {
    const input = { ...base, kind: "stat", field: "rankPoints", value: 100 };
    expect(adminUserMutationSchema.safeParse({ ...input, role: "ADMIN" }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, field: "passwordHash" }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, userId: "../../a" }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, reason: "  " }).success).toBe(false);
  });
  it("valide les rôles et les pseudonymes", () => {
    const input = { ...base, kind: "account", username: "Player_12", role: "USER", banned: false, profileVisibility: "PRIVATE", showCollection: true };
    expect(adminUserMutationSchema.safeParse(input).success).toBe(true);
    expect(adminUserMutationSchema.safeParse({ ...input, username: "a" }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, role: "DEV" }).success).toBe(true);
    expect(adminUserMutationSchema.safeParse({ ...input, role: "OWNER" }).success).toBe(false);
  });
});

describe("ajustements numériques", () => {
  it("définit, ajoute et retire sans passer sous zéro", () => {
    expect(adjustedValue(10, "SET", 0)).toBe(0);
    expect(adjustedValue(10, "ADD", 3)).toBe(13);
    expect(adjustedValue(10, "REMOVE", 10)).toBe(0);
    expect(() => adjustedValue(10, "REMOVE", 11)).toThrow("INSUFFICIENT");
    expect(() => adjustedValue(MAX_ADMIN_VALUE, "ADD", 1)).toThrow("LIMIT");
  });
});

describe("filtres et traductions", () => {
  it("borne la recherche et ignore les paramètres de pagination invalides", () => {
    expect(parseUserListParams({ q: "  abc  ", filter: "banned", page: "12" })).toEqual({ query: "abc", filter: "banned", page: 12, sort: "created", dir: "desc" });
    expect(parseUserListParams({ q: ["a"], filter: "unknown", page: "-1" })).toEqual({ query: "", filter: "all", page: 0, sort: "created", dir: "desc" });
    expect(parseUserListParams({ q: "a".repeat(500), page: "99999" }).query).toHaveLength(100);
    expect(parseUserListParams({ page: "99999" }).page).toBe(2000);
  });
  it("lit le tri et prend le sens naturel de la colonne par défaut", () => {
    expect(parseUserListParams({ sort: "name" })).toMatchObject({ sort: "name", dir: "asc" });
    expect(parseUserListParams({ sort: "coins", dir: "asc" })).toMatchObject({ sort: "coins", dir: "asc" });
    expect(parseUserListParams({ sort: "passwordHash", dir: "up" })).toMatchObject({ sort: "created", dir: "desc" });
    expect(parseUserListParams({ sort: ["name"] })).toMatchObject({ sort: "created" });
  });
  it("construit des liens courts et revient à la première page quand le tri change", () => {
    const params = parseUserListParams({ q: "abc", page: "3" });
    expect(adminUsersQuery(params)).toEqual({ q: "abc", page: "3" });
    expect(adminUsersQuery(params, { sort: "name", dir: "asc" })).toEqual({ q: "abc", sort: "name" });
    expect(adminUsersQuery(params, { sort: "name", dir: "desc" })).toEqual({ q: "abc", sort: "name", dir: "desc" });
    expect(adminUsersQuery(params, { page: 4 })).toEqual({ q: "abc", page: "4" });
  });
  it("inverse le sens de la colonne déjà triée", () => {
    expect(sortToggle({ sort: "name", dir: "asc" }, "name")).toEqual({ sort: "name", dir: "desc" });
    expect(sortToggle({ sort: "name", dir: "desc" }, "coins")).toEqual({ sort: "coins", dir: "desc" });
  });
  it("fournit les mêmes textes en français et en anglais", () => {
    const keys = (obj: object, prefix = ""): string[] => Object.entries(obj).flatMap(([key, value]) => typeof value === "object" ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`]);
    expect(keys(fr.admin.users).sort()).toEqual(keys(en.admin.users).sort());
  });
});

describe("ordre d'un retrait en nombre", () => {
  const copy = (status: string, marks: { heritage?: number; printing?: number; showcases?: number; auctions?: number } = {}) =>
    removalRank({ status, heritage: marks.heritage ?? 0, printing: marks.printing ?? null, showcases: marks.showcases ?? 0, auctions: marks.auctions ?? 0 });

  it("prend le libre, puis l'exposé ou lié à une vente, puis la pièce spéciale, puis l'engagé", () => {
    const ranks = [copy("COLLECTION"), copy("COLLECTION", { showcases: 1 }), copy("COLLECTION", { auctions: 1 }), copy("COLLECTION", { heritage: 2 }), copy("COLLECTION", { printing: 1, showcases: 1 }), copy("EXPEDITION"), copy("AUCTION", { heritage: 1 })];
    expect(ranks).toEqual([0, 1, 1, 2, 3, 4, 6]);
  });
});
