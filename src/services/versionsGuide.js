// Plain-English guide to every Practice version. The names and keys match aws/live/variants.py (a test checks this).
// Display only. Nothing here changes how a version trades.
export const VERSION_GROUPS = [
  { title: "The starting points", versions: [
    { key: "scalp-standard", name: "Scalp · standard", takes: "Setups the automatic Scalp rules accept (these always score 100).", skips: "No extra checks.", exit: "The normal exits: target 1R, sell after 12 minutes, normal profit protection.", learn: "The baseline. Every other Scalp version is compared with this." },
    { key: "scalp-every", name: "Scalp · every setup", takes: "Setups the automatic rules rejected, if a manual ticket exists and the score is 70 or more.", skips: "No extra checks.", exit: "Same exits as standard.", learn: "Whether the rejected setups were worth taking." },
    { key: "scalp-loose", name: "Scalp · looser profit rule", takes: "Same trades as standard.", skips: "No extra checks.", exit: "Profit protection starts at +6% (not +3%) and keeps 70% of the best profit (not 50%).", learn: "Whether giving trades more room earns more." },
  ] },
  { title: "One check each", versions: [
    { key: "scalp-stop", name: "Scalp · bigger stop", takes: "Standard setups.", skips: "Skips when the Nifty stop is under half the recent average candle size.", exit: "Same as standard.", learn: "Do tight stops lose more often?" },
    { key: "scalp-candle", name: "Scalp · strong candle", takes: "Standard setups.", skips: "Skips when the signal candle's body is under 60% of its size.", exit: "Same as standard.", learn: "Do weak candles lose more often?" },
    { key: "scalp-volume", name: "Scalp · volume spike", takes: "Standard setups.", skips: "Skips unless Nifty futures volume is at least 1.2 times the last 20 candles.", exit: "Same as standard.", learn: "Does heavy volume help?" },
    { key: "scalp-retest", name: "Scalp · retest first", takes: "Standard setups.", skips: "Skips the first break. Buys only after the price ran past the level and came back close.", exit: "Same as standard.", learn: "Is waiting for the retest better?" },
    { key: "scalp-minstop", name: "Scalp · minimum stop", takes: "Standard setups.", skips: "Skips when the Nifty stop is under 10 points.", exit: "Same as standard.", learn: "Do very small stops get knocked out by noise?", isNew: true },
    { key: "scalp-cutoff", name: "Scalp · late-day cutoff", takes: "Standard setups.", skips: "Skips any setup from 2:30 pm.", exit: "Same as standard.", learn: "Is a late-day loss a pattern?", isNew: true },
    { key: "scalp-earlylock", name: "Scalp · early profit lock", takes: "Standard setups.", skips: "No extra checks.", exit: "At +1.5% (about ₹700 on ₹47,000) the stop moves to 0.5% below your buy price. From +3% the normal profit protection takes over. Everything else as standard.", learn: "Does locking a small profit early save trades that fall back?", isNew: true },
  ] },
  { title: "Stacks: several checks together", versions: [
    { key: "scalp-light", name: "Scalp · light stack", takes: "Starts from \"every setup\" (score 70 or more).", skips: "Skips after 2:30 pm, AND skips if the stop is under 10 points. Both must pass.", exit: "Same as standard.", learn: "Do the two best-supported checks together beat plain \"every setup\"?", isNew: true },
    { key: "scalp-full", name: "Scalp · full stack", takes: "Starts from \"every setup\" (score 70 or more).", skips: "The light stack PLUS retest first PLUS volume spike. Every check must pass.", exit: "Same as standard.", learn: "Does adding more checks help, or just cut the number of trades?", isNew: true },
  ] },
  { title: "Stop-fill tests (Practice only)", versions: [
    { key: "scalp-widegap", name: "Scalp · wider stop gap", takes: "Standard setups.", skips: "No extra checks.", exit: "Same as standard, but the stop's sell limit sits 2% below the stop price (not 1 tick). A fast drop is more likely to still fill.", learn: "Does a wider limit cut the \"Stop did not fill\" losses?", isNew: true },
    { key: "scalp-quickexit", name: "Scalp · quicker stop fallback", takes: "Standard setups.", skips: "No extra checks.", exit: "Same as standard, but if price stays past the stop limit it sells after 1 second (not 3).", learn: "Does selling sooner after a gap lose less?", isNew: true },
    { key: "scalp-widequick", name: "Scalp · wider gap + quicker fallback", takes: "Standard setups.", skips: "No extra checks.", exit: "Both changes together: 2% limit gap and a 1 second fallback.", learn: "Do the two fixes work better combined?", isNew: true },
  ] },
  { title: "13-point", versions: [
    { key: "core-standard", name: "13-point · standard", takes: "Setups the 13-point rules accept.", skips: "No extra checks.", exit: "Normal 13-point exits.", learn: "The baseline for 13-point." },
    { key: "core-room", name: "13-point · room check", takes: "Standard setups.", skips: "Skips when there are under 75 points of room before the next barrier.", exit: "Same as standard.", learn: "Does room matter?" },
    { key: "core-time", name: "13-point · time blocks", takes: "Standard setups.", skips: "No trades from 12:30 to 1:00 pm, or from 3:00 pm.", exit: "Same as standard.", learn: "Are the quiet hours worth avoiding?" },
    { key: "core-volume", name: "13-point · volume spike", takes: "Standard setups.", skips: "Skips unless futures volume is at least 1.2 times the last 20 candles.", exit: "Same as standard.", learn: "Does volume help 13-point?" },
    { key: "core-all", name: "13-point · all filters", takes: "Standard setups.", skips: "Room check, time blocks and volume spike. Every check must pass.", exit: "Same as standard.", learn: "Do all three together beat plain 13-point?", isNew: true },
  ] },
];
export const VERSION_COUNT = VERSION_GROUPS.reduce((n, g) => n + g.versions.length, 0);
