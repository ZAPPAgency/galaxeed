// Galaxeed - game state: defaults, load/save, migrations, daily helpers
"use strict";

function todayStr(d) {
  d = d || new Date();
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function daysBetween(a, b) {
  const da = new Date(a + "T00:00:00"),
    db = new Date(b + "T00:00:00");
  return Math.round((db - da) / 86400000);
}

// excludeIds keeps yesterday's 3 quests from being reselected today - with
// no exclusion, a purely random pick from 27 templates has decent odds of
// resurfacing 1-2 of the same ones, which reads as "the quests didn't
// actually reset" even though the reset itself ran correctly (verified:
// ensureDailyQuests fires every frame via updateQuestNotifDot, so the date
// check is never stale for more than a fraction of a second past midnight).
function pickDailyQuests(excludeIds) {
  const pool = QUEST_POOL.filter(
    (q) => !excludeIds || !excludeIds.includes(q.id),
  );
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool
    .slice(0, 3)
    .map((q) => ({ id: q.id, progress: 0, done: false, claimed: false }));
}

function freshGrid(state) {
  const unlocked = new Array(TOTAL).fill(false);
  const godEffects = getGodEffects(state);
  const extra =
    state.skills.swarm + Math.round(godEffects.extraStartCells || 0);
  const startCells = INITIAL_UNLOCKED.slice();
  // additional starting cells from the Swarm skill: nearest locked neighbours of the initial block
  if (extra > 0) {
    const candidates = [
      6, 12, 18, 19, 20, 5, 4, 3, 2, 1, 0, 23, 24, 25, 26, 27, 28, 29,
    ];
    for (let i = 0; i < extra && i < candidates.length; i++)
      startCells.push(candidates[i]);
  }
  startCells.forEach((i) => {
    unlocked[i] = true;
  });
  const grid = new Array(TOTAL).fill(null);
  grid[8] = { tier: 1 };
  grid[9] = { tier: 1 };
  return { grid, unlocked };
}

function defaultState() {
  const state = {
    version: SAVE_VERSION,
    stardust: 0,
    gems: 0,
    cosmicEnergy: 0,
    grid: new Array(TOTAL).fill(null),
    unlocked: new Array(TOTAL).fill(false),
    extraUnlockedCount: 0,
    manualSpawnCount: 0,
    tutorialSeen: false,
    lastSaveTime: Date.now(),

    runStardustEarned: 0,
    maxTierThisRun: 1,
    runStartedAt: Date.now(), // reset at every Big Bang/restart - see performBigBang/restartRun

    lifetime: {
      stardustEarned: 0,
      gemsEarned: 0,
      fusions: 0,
      maxTierEver: 1,
      bigBangCount: 0,
      adsWatched: 0, // rewarded ads actually watched (excludes ones skipped via adsRemoved) - see input.js watchRewardedAd
      bestBigBangMs: null, // fastest time-to-Big-Bang ever recorded, see performBigBang
    },

    dailyStats: { date: null, stardustAtDayStart: 0 }, // see ensureDailyStats() - powers the Stardust info popup's "today" figure

    skills: { prod: 0, swarm: 0, gravity: 0, echo: 0, luck: 0 },
    // Run upgrades (RUN_UPGRADE_TREE): bought with Stardust, reset at every Big Bang.
    runUpgrades: { catalyst: 0, resonance: 0, surge: 0, cadence: 0 },
    ownedSkins: ["classic"], // free starting set
    equippedEmojiSet: "classic",
    // Artwork or emoji for the equipped set. Tiers without artwork fall back to emoji.
    iconStyle: "illustrated", // "illustrated" | "emoji"

    // One-time promo popups (checkFusionPromo, retention.js): each fires at most once.
    promptsShown: {
      starterPack: false,
      vipPass: false,
      removeAdsPrompt: false,
    },
    // "Don't ask again" checkboxes of confirm modals, keyed by dontAskKey.
    dontAskAgain: {},
    // Secret easter egg ids (EASTER_EGGS). The counter stays hidden until the first one.
    easterEggs: { unlockedIds: [] },
    // Minimum real time between two promo popups (PROMO_MIN_GAP_MS, retention.js).
    lastPromoShownAt: 0,

    dailyLogin: {
      lastClaimDay: null,
      streak: 0,
      cycleDay: 1,
      streakFreezeCharges: 0,
    },

    quests: {
      date: null,
      active: [],
      bonusAd: { done: false, claimed: false },
    },
    questsCompletedTotal: 0,

    achievements: { unlockedIds: [] },

    gods: {
      unlockedIds: [],
      currentGodId: null,
      erebusStreak: 0, // fusions since the last manual tap bonus (Erebus challenge)
      usedShortcutThisRun: false, // Morgorath challenge requires never using a gem-shop grid shortcut (Sauter une case / Échanger deux cases)
      morgorathChallengeCleared: false,
      usageCount: {}, // { godId: number of Big Bangs completed with that god equipped } - informational only
      powerLevel: {}, // { godId: purchased power level, see godPowerCost() } - actually scales that god's effect
    },
    moonMergesThisRun: 0, // toward MOON_MERGES_TO_CHOOSE_GOD (first-god ritual)

    cooldowns: { unlockCellAdUntil: 0, gemsAdUntil: 0 },
    // Rewards from a watched ad that haven't been used yet. Persisted because the OS
    // often reloads the WebView after a native ad, and the ad cooldown is already saved.
    adRewards: { freeSwap: false, autoClicker: false },
    dailySpin: { date: null, freeUsed: false, bonusUsed: false },
    // Free daily Gems claim (grantGemsFree, economy.js). `date` uses todayStr().
    gemsAdFree: { date: null, used: false },
    // Ad-for-Gems watches today. After GEMS_AD_STREAK_SIZE, cooldowns.gemsAdUntil
    // imposes a pause. Resets daily (ensureGemsAdStreak, retention.js).
    gemsAdStreak: { date: null, count: 0 },
    // targetIdx: cell auto-tapped; kept when the cell empties so it resumes on refill.
    // activeUntil <= now means inactive. freeUsedDate: one free use per day.
    // tutorialShown: the intro modal plays only once, ever.
    autoClicker: {
      targetIdx: null,
      activeUntil: 0,
      freeUsedDate: null,
      tutorialShown: false,
    },

    // starterPack: one-time purchase, so the shop and promo don't offer it again.
    iap: {
      removeAds: false,
      vipUntil: 0,
      ownedSkinPacks: [],
      stardustBoost: false,
      starterPack: false,
      vipLastGemsDay: null,
      // Store transaction IDs of consumables already credited (onBuyIAP, input.js).
      grantedTransactions: [],
    },

    settings: { sound: true, music: true, notifications: true },
    firstPlayedDay: todayStr(),
    profile: { name: "Étincelle", emoji: "👨‍🚀", color: "#f7b733" },
  };
  const seeded = freshGrid(state);
  state.grid = seeded.grid;
  state.unlocked = seeded.unlocked;
  return state;
}

function migrateFromV1(old) {
  const fresh = defaultState();
  fresh.stardust = old.stardust || 0;
  fresh.gems = old.gems || 0;
  fresh.grid = old.grid || fresh.grid;
  fresh.unlocked = old.unlocked || fresh.unlocked;
  fresh.extraUnlockedCount = old.extraUnlockedCount || 0;
  fresh.manualSpawnCount = old.manualSpawnCount || 0;
  fresh.tutorialSeen = !!old.tutorialSeen;
  fresh.lastSaveTime = old.lastSaveTime || Date.now();
  return fresh;
}

// Raw JSON save -> current state shape. Shared by loadState() (localStorage)
// and native-bridge.js (Preferences). Missing or corrupt save: new game.
function parseSave(raw) {
  if (!raw) return defaultState();
  try {
    const data = JSON.parse(raw);
    if (!data) return defaultState();
    if (data.version === 1) return migrateFromV1(data);
    if (data.version !== SAVE_VERSION) return defaultState();
    // fill any missing fields added by later updates (defensive against partial saves)
    const fresh = defaultState();
    return deepFill(migrateRetiredFields(data), fresh);
  } catch (e) {
    console.warn("Save corrompue, nouvelle partie.", e);
    return defaultState();
  }
}

function loadState() {
  try {
    return parseSave(localStorage.getItem(SAVE_KEY));
  } catch (e) {
    console.warn("localStorage indisponible, nouvelle partie.", e);
    return defaultState();
  }
}

// deepFill() only adds fields. This converts fields no longer read into their
// current equivalent. Must run on every load path: parseSave() and importSaveCode().
// Runs on the raw save, before deepFill(), so it can tell a missing field from a default one.
function migrateRetiredFields(state) {
  // Older saves showed the "remove ads" prompt when adsWatched hit exactly 5, with no flag.
  // Past 5, that prompt either already showed or was skipped for good: don't show it again.
  const prompts = state.promptsShown;
  if (
    (!prompts || prompts.removeAdsPrompt === undefined) &&
    state.lifetime &&
    state.lifetime.adsWatched >= 5
  ) {
    state.promptsShown = Object.assign({}, prompts, { removeAdsPrompt: true });
  }

  // gods.nextGodId: retired queue for a god applied at the next Big Bang.
  // Apply the queued god now instead of losing it.
  const gods = state.gods;
  if (gods && gods.nextGodId !== undefined) {
    if (gods.nextGodId && gods.unlockedIds.includes(gods.nextGodId))
      gods.currentGodId = gods.nextGodId;
    delete gods.nextGodId;
  }
  return state;
}

function deepFill(data, fresh) {
  for (const k in fresh) {
    if (data[k] === undefined) data[k] = fresh[k];
    else if (
      fresh[k] &&
      typeof fresh[k] === "object" &&
      !Array.isArray(fresh[k]) &&
      typeof data[k] === "object"
    ) {
      data[k] = deepFill(data[k], fresh[k]);
    }
  }
  return data;
}

function saveState(state) {
  state.lastSaveTime = Date.now();
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("Sauvegarde impossible", e);
  }
}

// Manual backup, independent of localStorage: lets the player copy their
// progress as a text code and paste it back later (move devices, recover after
// clearing site data). See docs/SAVE_BACKUP.md.
function exportSaveCode(state) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(state))));
}
function importSaveCode(code) {
  try {
    const json = decodeURIComponent(escape(atob(code.trim())));
    const data = JSON.parse(json);
    if (!data || typeof data.version !== "number") return null;
    if (data.version === 1) return migrateFromV1(data);
    return deepFill(migrateRetiredFields(data), defaultState());
  } catch (e) {
    return null;
  }
}

function productionMultiplier(state) {
  const skillMult = 1 + state.skills.prod * 0.03;
  const vipMult = isVipActive(state) ? 2 : 1;
  const godMult = getGodEffects(state).prodMult || 1;
  const iapBoostMult = state.iap.stardustBoost ? 1.5 : 1;
  // Only factor here that resets at every Big Bang.
  const runUpgradeMult = 1 + (state.runUpgrades.catalyst || 0) * 0.04;
  return skillMult * vipMult * godMult * iapBoostMult * runUpgradeMult;
}
function tierGodMultiplier(state, tier) {
  const bonus = getGodEffects(state).tierProdBonus;
  return bonus && tier >= bonus.minTier && tier <= bonus.maxTier
    ? bonus.mult
    : 1;
}
// Production keeps doubling past Genèse: a cycle-1 tier-1 tile counts as tier 15 (tileProgressTier),
// so merging two Genèse never lowers income. God tier bonuses only cover base tiers.
function tileBaseProd(state, tile) {
  const progress = tileProgressTier(tile);
  return tierProd(progress) * tierGodMultiplier(state, progress);
}
function effectiveTileProd(state, tile) {
  return tileBaseProd(state, tile) * productionMultiplier(state);
}
function totalProduction(state) {
  let p = 0;
  for (let i = 0; i < TOTAL; i++) {
    const t = state.grid[i];
    if (t) p += tileBaseProd(state, t);
  }
  return p * productionMultiplier(state);
}

// Stardust the auto-clicker adds per second while it runs: grantTapBonus (input.js)
// pays TAP_BONUS_PROD_SECONDS x the target tile's production every TAP_COOLDOWN_MS.
// Kept out of totalProduction(), which the main loop and computeOfflineGain() pay on their own.
function autoClickerProduction(state) {
  const ac = state.autoClicker;
  if (ac.targetIdx === null || ac.activeUntil <= Date.now()) return 0;
  const tile = state.grid[ac.targetIdx];
  if (!tile) return 0; // empty target: paused, like tickAutoClicker
  return (
    TAP_BONUS_PROD_SECONDS *
    effectiveTileProd(state, tile) *
    (1000 / TAP_COOLDOWN_MS)
  );
}
// Stardust the player's own taps are currently bringing in: what grantTapBonus (input.js)
// paid over the last MANUAL_TAP_RATE_WINDOW_MS, averaged over that window. Also prunes
// Game.recentTaps, which only this function reads.
function manualTapProduction() {
  const taps = Game.recentTaps;
  const cutoff = Date.now() - MANUAL_TAP_RATE_WINDOW_MS;
  while (taps.length > 0 && taps[0].at <= cutoff) taps.shift();
  let sum = 0;
  for (const tap of taps) sum += tap.amount;
  return sum / (MANUAL_TAP_RATE_WINDOW_MS / 1000);
}
// Rate shown to the player: everything Stardust is currently coming in at.
function displayedProduction(state) {
  return (
    totalProduction(state) +
    autoClickerProduction(state) +
    manualTapProduction()
  );
}

function isVipActive(state) {
  return state.iap.vipUntil > Date.now();
}
function adsRemoved(state) {
  return state.iap.removeAds || isVipActive(state);
}
// Native only: RevenueCat decides what the player owns. Gems are never touched here:
// consumables are credited once, at purchase time.
function applyEntitlements(state, customerInfo) {
  const active = customerInfo.entitlements.active;
  state.iap.removeAds = Boolean(active[ENTITLEMENT_NO_ADS]);
  state.iap.vipUntil = active[ENTITLEMENT_VIP] ? active[ENTITLEMENT_VIP].expirationDateMillis : 0;
}
// Owned one-time purchases are hidden from the shop and promos.
// Consumables and the subscription always return false.
function isOneTimeIapOwned(state, productId) {
  switch (productId) {
    case "remove_ads":
      return state.iap.removeAds;
    case "stardust_boost":
      return state.iap.stardustBoost;
    case "starter_pack":
      return state.iap.starterPack;
    default:
      return false;
  }
}
// VIP's "débloque tous les skins" perk is a subscription benefit, not a
// permanent grant - it must stop working the moment vipUntil lapses, so it's
// checked here rather than pushed into ownedSkins (which never expires).
function isSkinOwned(state, skinId) {
  return state.ownedSkins.includes(skinId) || isVipActive(state);
}

// ---- Daily stats (Stardust info popup's "aujourd'hui" figure) ----
function ensureDailyStats(state) {
  if (state.dailyStats.date !== todayStr()) {
    state.dailyStats = {
      date: todayStr(),
      stardustAtDayStart: state.lifetime.stardustEarned,
    };
  }
}

function offlineCapHours(state) {
  const godBonus = getGodEffects(state).offlineCapBonusH || 0;
  const base = BASE_OFFLINE_CAP_H + state.skills.echo * 2 + godBonus;
  const capped = Math.min(base, MAX_OFFLINE_CAP_H);
  return isVipActive(state) ? Math.min(capped * 2, 48) : capped;
}

function autoSpawnIntervalMs(state) {
  const reduction = Math.min(state.skills.gravity * 0.05, 0.4);
  const godMult = getGodEffects(state).spawnSpeedMult || 1;
  // Separate from `reduction`'s cap. MIN_AUTO_SPAWN_MS stays the floor.
  const runUpgradeMult = Math.max(
    0.4,
    1 - (state.runUpgrades.cadence || 0) * 0.04,
  );
  return Math.max(
    MIN_AUTO_SPAWN_MS,
    BASE_AUTO_SPAWN_MS * (1 - reduction) * godMult * runUpgradeMult,
  );
}

function emptyUnlockedIndices(state) {
  const out = [];
  for (let i = 0; i < TOTAL; i++)
    if (state.unlocked[i] && !state.grid[i]) out.push(i);
  return out;
}
function unlockedCount(state) {
  return state.unlocked.reduce((a, b) => a + (b ? 1 : 0), 0);
}
