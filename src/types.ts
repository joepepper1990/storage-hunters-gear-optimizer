import type { CompanionProposal } from './companion/historyChanges';
import type { AppliedChange } from './companion/autoApply';

export type Slot = 'Head' | 'Back' | 'Wrist';
export type AuthKind = 'None' | 'Normal' | 'Premium' | 'Limited' | 'Alien' | 'Carnival';
export type ThemeMode = 'system' | 'light' | 'dark';
export type Verdict = 'EQUIP' | 'KEEP' | 'SAFE TO DISCARD';
export type LikelihoodClass = 'VERY HIGH' | 'HIGH' | 'MEDIUM' | 'LOW' | 'VERY LOW';
export type Confidence = 'Unknown' | 'Low' | 'Medium' | 'High' | 'Empirical';
export type MainAuctionContext = 'Neutral' | 'Day' | 'Night' | 'Rain';
export type GearLoadoutName = 'Main Auction' | 'Day Auction' | 'Night Auction' | 'Rain Auction' | 'Drink Prep' | 'Grading' | 'Shop / Idle';

export interface GearLoadoutMembership {
  loadout: GearLoadoutName;
  context?: MainAuctionContext;
  /** Dynamic sensitivity state that caused this membership, when not the central state. */
  scenario?: string;
  selected: boolean;
  tied: boolean;
}

export interface TrophyModifier {
  mutation: string;
  boostPct: number;
}

export interface GavelCharm {
  type: 'Clover' | 'Mosaic' | 'Moon' | 'Diamond' | 'Magnifier' | 'Star' | 'Stopwatch';
  value: number;
}

/** Where an item is, from the companion's reading of Item History. Metadata only: never identity. */
export type ItemLocation = 'inventory' | 'storage' | 'shelf' | 'lost-found' | 'plot';
export const ITEM_LOCATIONS: ItemLocation[] = ['inventory', 'storage', 'shelf', 'lost-found', 'plot'];

export interface GavelTrophy {
  location?: ItemLocation;
  charm?: GavelCharm;
  displayedValue?: number;
  id: string;
  name: string;
  modifiers: TrophyModifier[];
  conditionPct?: number;
  /** Star grade shown on the Gavel (0 = not graded). Undefined when not recorded. */
  gradeStars?: number;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TrophyMutationWeight {
  mutation: string;
  multiplier: number;
  enabled: boolean;
  confidence: 'Confirmed' | 'Community' | 'Uncertain';
}

export interface TrophyOptimiserSettings {
  maxActive: number;
  mutationWeights: TrophyMutationWeight[];
}

export interface TrophyCombinationResult {
  trophies: GavelTrophy[];
  score: number;
  totalBoosts: Record<string, number>;
  weightedContributions: Record<string, number>;
}

export interface GearStats {
  luck: number;
  energy: number;
  tip: number;
  walk: number;
  vehicle: number;
  recovery: number;
  zone: number;
  arrowReduction: number;
  npc: number;
}

export interface Authentication {
  kind: AuthKind;
  effect: string;
  value: number;
  secondaryValue?: number;
  notes?: string;
  /**
   * Observed stat change caused by the current authentication itself.
   * Kept separate from GearItem.stats so rerolling cannot permanently bake
   * Focused (or another authentication-derived display change) into base stats.
   */
  statDeltas?: Partial<GearStats>;
}

export interface GearItem {
  /** Original inventory evidence; different photographs can represent distinct copies. */
  sourceImage?: string;
  /** Stats await owner verification. Runtime zero placeholders are not confirmed stats. */
  needsReview?: boolean;
  metadataUncertain?: string[];
  reviewNotes?: string;
  rarity?: string;
  gradeStarColour?: string;
  foundBy?: string;
  foundDate?: string;
  location?: ItemLocation;
  id: string;
  baseName: string;
  name: string;
  slot: Slot;
  /** Visual item mutation/prefix; not automatically a stat multiplier. */
  mutation?: string;
  /** Displayed item condition (0-100); metadata only until game impact is verified. */
  conditionPct?: number;
  /** Star grade shown on the item (0 = not graded). Undefined when not recorded. */
  gradeStars?: number;
  displayedValue?: number;
  stats: GearStats;
  authenticated: boolean;
  authentication: Authentication;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AlgorithmSettings {
  version: '2.3';
  arrowPolicy?: 'minimum';
  goalMode?: 'arrow' | 'luck';
  luckTarget?: number;
  droughtbreakerStacks?: number;
  goldenHourLuck?: number;
  intermissionLuck?: number;
  luckWeight: number;
  /** Weight of Bid Arrow below the band; inside the band more Arrow adds nothing. */
  arrowWeight: number;
  /** Required combined Bid Arrow reduction band for auction sets (inclusive). */
  arrowTargetMin: number;
  arrowTargetMax: number;
  npcWeight: number;
  npcBreakpoint1: number;
  npcBreakpoint2: number;
  npcMultiplier2: number;
  npcMultiplier3: number;
  energyWeight: number;
  energyTarget: number;
  energySecondStageMultiplier: number;
  energyCeiling: number;
  zoneWeight: number;
  zoneBreakpoint1: number;
  zoneBreakpoint2: number;
  zoneMultiplier2: number;
  zoneMultiplier3: number;
  tipWeight: number;
  recoveryWeight: number;
  /** Largest Neutral auction loss (%) a certificate roll may cause and still count as an improvement. Policy, not game data. */
  mainMaterialLossPct: number;
  vehicleWeight: number;
  walkWeight: number;
  /** Specialist priorities (0 = ignore). Higher priorities are considered first after Main Auction. */
  drinkPriority: number;
  gradingPriority: number;
  shopPriority: number;
  /** Shop / Idle utility per point of Tip Chance and NPC Offers Bonus. */
  shopTipWeight: number;
  shopNpcWeight: number;
}

export interface ScoreBreakdown {
  core: number;
  passive: number;
  total: number;
  luck: number;
  arrow: number;
  npc: number;
  energy: number;
  zone: number;
  tip: number;
  recovery: number;
  vehicle: number;
  walk: number;
  passiveDetails: Array<{ label: string; score: number; provisional?: boolean }>;
  hasUnknownProtectedPassive: boolean;
  hasProvisionalPassive: boolean;
}

export interface CombinedStats extends GearStats {}

export interface CombinationResult {
  head: GearItem;
  back: GearItem;
  wrist: GearItem;
  stats: CombinedStats;
  score: ScoreBreakdown;
  wastedArrow: number;
  penalisedArrow: number;
  wastedEnergy: number;
}

export interface DominanceResult {
  dominated: boolean;
  dominator?: GearItem;
  worstCaseAdvantage?: number;
  reason: string;
  provisionalSensitive?: boolean;
}

export interface ItemAnalysis {
  item: GearItem;
  verdict: Verdict;
  reason: string;
  standalone: ScoreBreakdown;
  dominance?: DominanceResult;
  currentlyEquipped: boolean;
  loadoutMemberships: GearLoadoutMembership[];
}

export interface AuthModelEntry {
  id: string;
  /** Exact owned certificate tier this model row applies to. Legacy rows may omit this. */
  certificateInventoryType?: OwnedCertificate['type'];
  certificateType: 'Normal Certificate of Authenticity' | 'Premium Certificate of Authenticity' | 'Limited Certificate of Authenticity' | 'Certificate of Alienticity' | 'Certificate of Clownticity';
  slot: Slot | 'Any';
  outcome: string;
  category: string;
  assumedLikelihoodClass: LikelihoodClass;
  observedSampleCount: number;
  observedValues: number[];
  min?: number;
  typical?: number;
  max?: number;
  /** Confidence in the mechanic/range model itself. */
  confidence: Confidence;
  /** Confidence arising only from observed roll sample size. */
  empiricalConfidence?: Confidence;
  enabled: boolean;
}

export interface CertificateRollLog {
  id: string;
  date: string;
  certificateType: AuthModelEntry['certificateType'];
  itemId: string;
  itemName: string;
  slot: Slot;
  previousAuthentication: string;
  previousValue: number;
  newAuthentication: string;
  newValue: number;
  improvedBestSet: boolean;
  bestScoreBefore: number;
  bestScoreAfter: number;
  certificateId?: string;
  certificateGradeStars?: number;
  certificateMutation?: string;
  /** Exact owned certificate inventory type used for this roll (Wooden, Ripped, Premium or Limited). */
  certificateInventoryType?: OwnedCertificate['type'];
  normalizedRollPosition?: number;
  /** Authentication-owned stat deltas observed on the resulting item. */
  observedStatDeltas?: Partial<GearStats>;
  /** Data/model conflicts detected when the roll was recorded or corrected. */
  modelWarnings?: string[];
}

export interface CertificateTarget {
  item: GearItem;
  action: 'AUTHENTICATE' | 'RE-AUTHENTICATE';
  heuristicScore: number;
  likelihood: LikelihoodClass;
  currentAuthMarginalValue: number;
  gapWithoutCurrentAuth: number;
  outcomeThresholds: Array<{ outcome: string; minimumRoll?: number; unit?: string; note?: string }>;
  reasons: string[];
}

/** A research finding in use: a star's value from regrades, or certificate ranges widened to what was seen. */
export interface ApprovedFinding {
  id: string;
  approvedAt: string;
  /** Observations behind it when approved. */
  samples: number;
  perStar?: number;
  /** Catalogue rows widened, with their range before, so Stop using can put it back. */
  rows?: Array<{ id: string; min: number; max: number; before: { min?: number; max?: number } }>;
}

export interface OwnedCertificate {
  id: string;
  type: 'Wooden Certificate of Authenticity' | 'Ripped Certificate of Authenticity' | 'Premium Certificate of Authenticity' | 'Limited Certificate of Authenticity' | 'Certificate of Clownticity'
    /** Tracked only: its outcomes are not known yet, so it is never used for advice (see certificateAdvisable). */
    | 'Thanksgiving Certificate of Authenticity';
  quantity: number;
  displayedValue?: number;
  conditionPct?: number;
  rarity?: string;
  /** Star grade shown on the physical certificate. */
  gradeStars?: number;
  /** Mutation shown on the physical certificate, when present. */
  mutation?: string;
}

export interface AppData {
  schemaVersion: 25;
  gear: GearItem[];
  settings: AlgorithmSettings;
  authModel: AuthModelEntry[];
  rollLog: CertificateRollLog[];
  ownedCertificates: OwnedCertificate[];
  theme: ThemeMode;
  trophies: GavelTrophy[];
  trophySettings: TrophyOptimiserSettings;
  looseCharms?: GavelCharm[];
  /** Stat change seen when an item was regraded, used to work out what a star is worth. */
  gradeObservations: GradeObservation[];
  /** Research findings the owner chose to use (Settings → Research). Each can be stopped, which puts back what it changed. */
  approvedFindings?: ApprovedFinding[];
  /**
   * Changes the Ally companion found: `proposals` wait for the owner on the phone, `applied` were
   * made automatically (each can be undone). `autoApply` false turns automatic changes off.
   */
  companionInbox?: { proposals: CompanionProposal[]; resolved: string[]; applied?: AppliedChange[]; autoApply?: boolean;
    /** The worn set's totals, as last read from the game's TOTAL BONUSES box. */
    worn?: { luck: number; arrowReduction: number; seenAt: string };
    /** The piece worn in each slot, from the EQUIPPED badge on the Accessories tab (record id and when it was seen). */
    wornPieces?: Partial<Record<Slot, { id: string; seenAt: string }>> };
}

export interface GradeObservation {
  id: string;
  date: string;
  itemName: string;
  fromStars: number;
  toStars: number;
  /** New displayed stats divided by old, taken across the item's stats. */
  ratio: number;
}
