/* ============================================================
   ESCAPE FROM NEW YORK — card decks
   Groups: Equipment (20) · Special (3) · Encounters (31) · Clues (2×locations + 22)
   ============================================================ */

/* Locations come from the board model (the orange spaces actually on the
   board), so the decks can never reference a space that doesn't exist. */
import { BOARD } from "./board.js";
function LOCATIONS() {
  return BOARD.locations.length ? BOARD.locations : [];
}

/* ---------- EQUIPMENT DECK (20) ----------
   Each player is dealt one of each: MAC-10, Pistol, Flare Gun, Gulf Fire, Homer */
export const EQUIPMENT_TYPES = [
  { type: "equipment", name: "MAC-10",   group: "weapon",   weapon: 2,  text: "Weapon card. Adds +2 to your combat die roll." },
  { type: "equipment", name: "PISTOL",   group: "weapon",   weapon: 1,  text: "Weapon card. Adds +1 to your combat die roll." },
  { type: "equipment", name: "FLARE GUN", group: "flare",    text: "Adds +2 to a die roll when avoiding an encounter. May be used once, then discarded." },
  { type: "equipment", name: "GULF FIRE", group: "gulf",     text: "A jet-boosted sailplane. Only SNAKE or BRAIN can fly it: with the President or the Tape, be on your starting space, then use the Gulf Fire at the start of your next turn to escape New York. The DUKE and CABBIE escape by bridge only." },
  { type: "equipment", name: "HOMER",    group: "homer",    text: "Gives information on the location of the President or the Tape. When used, draw two Clue cards instead of one. Used once, then discarded." },
];
function buildEquipmentDeck() {
  const deck = [];
  for (let i = 0; i < 4; i++) for (const t of EQUIPMENT_TYPES) {
    deck.push({ ...t, id: `eq-${t.name}-${i}`, consumable: t.group === "flare" || t.group === "homer" });
  }
  return deck;
}

/* ---------- SPECIAL CARDS (3) ---------- */
function buildSpecialDeck() {
  return [
    { type: "special", id: "sp-ends", name: "GAME ENDS IN 3 TURNS", group: "ends", text: "All players have only three turns before the game ends. The winner is then decided by the tie-break order." },
    { type: "special", id: "sp-president", name: "THE PRESIDENT", group: "president", text: "The President of the United States. Rescue him and escape within 24 hours or there will be a nuclear war." },
    { type: "special", id: "sp-tape", name: "THE TAPE", group: "tape", text: "A vitally important tape stolen from the President after his plane crashed. It contains information necessary for national security." },
  ];
}

/* ---------- ENCOUNTER DECK (31) ----------
   colors: on which board colors the encounter triggers (R/W/G)
   avoid/befriend: roll strictly higher on one die (null = not possible)
   combat: roll die + weapon + befriended cards must exceed this */
const ENCOUNTERS = [
  { name: "SLAG", faction: "legion", colors: ["R"], avoid: 4, befriend: null, combat: 8, text: "This barbaric giant is one of Snake's enemies. Champion of the arena of death at Madison Square Garden." },
  { name: "SLAG", faction: "legion", colors: ["R", "W"], avoid: 5, befriend: null, combat: 9, text: "Slag has come out of the arena hungry. No befriend — fight or avoid." },
  { name: "THE DUKE", colors: ["R", "W"], avoid: 5, befriend: "duke", special: "duke", character: "duke", combat: 7, text: "Boss of New York City — every gang on the island works for him. Holds the President for ransom. To befriend: offer a MAC-10 or Pistol, then roll 4 or greater." },
  { name: "ROMERO", faction: "legion", colors: ["R", "W"], avoid: 4, befriend: 6, combat: 5, text: "The Duke's lieutenant, known for his teeth filed to points." },
  { name: "ROMERO", faction: "legion", colors: ["G"], avoid: 5, befriend: 5, combat: 4, text: "Romero is collecting 'tribute' in the park district." },
  { name: "BRAIN", faction: "legion", colors: ["W"], avoid: 4, befriend: 5, combat: 4, special: "brain", character: "brain", text: "Criminal mastermind and Snake's old friend. If you successfully befriend Brain, draw one extra Clue card that turn." },
  { name: "BRAIN", faction: "legion", colors: ["R"], avoid: 4, befriend: 5, combat: 4, special: "brain", character: "brain", text: "Brain is testing a homemade gas mine near the bridge approaches." },
  { name: "MAGGIE", faction: "legion", colors: ["W", "G"], avoid: 5, befriend: 5, combat: 3, text: "Brain's girlfriend. Desperate for both of them to escape from New York." },
  { name: "MAGGIE", faction: "legion", colors: ["R"], avoid: 5, befriend: 6, combat: 3, text: "Maggie is running messages between the gangs." },
  { name: "CABBIE", faction: "legion", colors: ["R", "G"], avoid: 5, befriend: 4, combat: 3, special: "cabbie", character: "cabbie", text: "He hid his old cab and plenty of gasoline before the prison wall went up. As long as Cabbie is in your hand, you may move as if you had a car card." },
  { name: "CABBIE", faction: "legion", colors: ["W"], avoid: 5, befriend: 4, combat: 3, special: "cabbie", character: "cabbie", text: "Cabbie respects the Duke's authority — and will take you anywhere in the island." },
  { name: "PSYCHO METH HEADS", faction: "rival", colors: ["R", "W"], avoid: 5, befriend: 4, combat: 5, text: "Meth-fried husks of the island's former inmates — they fight anything that isn't them." },
  { name: "RIVAL STREET GANGS (THE DON)", faction: "rival", colors: ["G", "W"], avoid: 4, befriend: 5, combat: 6, text: "Street gangs belonging to Donald - The Don — they answer to no one on the island." },
  { name: "URBAN SURVIVALIST", faction: "rival", colors: ["W", "G"], avoid: 5, befriend: 4, combat: 4, text: "A hardened survivor of the wall — trusts no legion, trusts no one." },
  { name: "LONE WOLF (EX-MILITARY)", faction: "rival", colors: ["R", "G"], avoid: 4, befriend: 5, combat: 6, text: "An ex-military soldier gone feral — drills like a sergeant, fights like a wolf." },
  { name: "THE CRAZIES (HORDE)", colors: ["R", "G"], avoid: 6, befriend: null, combat: 6, text: "A hungry horde of the criminally insane comes up from the subways at night. They may not be befriended." },
  { name: "CRAZED INDIVIDUAL", colors: ["G"], avoid: 5, befriend: 4, combat: 3, text: "A single crazed individual wanders the park, searching for food." },
  { name: "CRAZED INDIVIDUAL", colors: ["R"], avoid: 5, befriend: 4, combat: 4, text: "A crazed individual has barricaded a tenement." },
  { name: "DUKE'S CARAVAN", faction: "legion", colors: ["R"], avoid: 5, befriend: 5, combat: 5, text: "The Duke's personal street gang, travelling in a large steam-powered car. May be met as a large caravan." },
  { name: "DUKE'S CARAVAN", faction: "legion", colors: ["W"], avoid: 5, befriend: 6, combat: 5, text: "The caravan is moving a load of 'supplies' through the white district." },
  { name: "DUKE'S ENFORCER", faction: "legion", colors: ["R", "W"], avoid: 5, befriend: 5, combat: 3, text: "A single enforcer for The Duke is watching you from a rooftop." },
  { name: "DUKE'S ENFORCER", faction: "legion", colors: ["G"], avoid: 5, befriend: 5, combat: 3, text: "One of the Duke's thugs is foraging near the park and spots you." },
  { name: "ROOFTOP GANG", faction: "legion", colors: ["W"], avoid: 4, befriend: 5, combat: 4, text: "One of the gangs of thugs The Duke uses to run the island — they hold the white district rooftops." },
  { name: "ROOFTOP GANG", faction: "legion", colors: ["G"], avoid: 4, befriend: 5, combat: 4, text: "The gang is holding a turf dispute over the park district." },
  { name: "PUNK GANG", colors: ["R", "W"], avoid: 4, befriend: 4, combat: 4, text: "The younger criminals assault those unfortunate enough to travel through Punk territory, carrying baseball bats." },
  { name: "PUNK GANG", colors: ["R"], avoid: 5, befriend: 4, combat: 4, text: "A Punk gang blocks the street, demanding 'toll'." },
  { name: "PUNK 'HOT SHOT'", colors: ["R"], avoid: 4, befriend: 5, combat: 4, text: "A single 'hot shot' with a switchblade sizes you up." },
  { name: "PUNK 'HOT SHOT'", colors: ["W"], avoid: 4, befriend: 5, combat: 3, text: "The hot shot wants your watch — or your life." },
  { name: "THE DRUNK", colors: ["G"], avoid: null, befriend: null, combat: null, special: "drunk", text: "If you encounter a drunk, you lose one turn: you may not move, draw an Encounter, or draw a Clue card next turn." },
  { name: "ACCIDENT", colors: ["R", "W", "G"], avoid: null, befriend: null, combat: null, special: "accident", cards: 1, text: "An accident! The player to your right immediately draws 1 card from your hand and discards it on the proper pile. An accident may not be avoided." },
  { name: "ACCIDENT", colors: ["R", "W"], avoid: null, befriend: null, combat: null, special: "accident", cards: 1, text: "An accident! The player to your right immediately draws 1 card from your hand and discards it on the proper pile. An accident may not be avoided." },
  { name: "ACCIDENT", colors: ["G"], avoid: null, befriend: null, combat: null, special: "accident", cards: 1, text: "A supply drop crashes! The player to your right immediately draws 1 card from your hand and discards it on the proper pile. An accident may not be avoided." },
  { name: "HELI PATROL", colors: ["R"], avoid: 6, befriend: null, combat: 6, notFor: "snake", text: "Helicopters constantly circle the island. The patrol spots you — they may not be befriended. The guards never attack Snake Plissken — he works for them." },
  { name: "HELI PATROL", colors: ["G"], avoid: 5, befriend: null, combat: 5, notFor: "snake", text: "A patrol helicopter dips low over the park to search. The guards never attack Snake Plissken — he works for them." },
  { name: "FOOD DROP SCUFFLE", colors: ["G"], avoid: 5, befriend: 4, combat: 2, text: "Criminals fight over the monthly food drop by air into Central Park. Join in, or stand aside." },
];
/* ---------- LOCATION ENCOUNTERS ----------
   Certain buildings have their own signature presence — a themed encounter that
   triggers when a player ends a turn on that space. A location may list several;
   one is picked at random. These are ephemeral: they belong to the building,
   never the encounter deck. */
export const LOCATION_ENCOUNTERS = {
  "N.Y.S.E.": [
    { name: "WALL STREET CULTISTS", avoid: 5, befriend: 5, combat: 6, text: "Cultist gang members who work for The Duke guard the exchange, chanting over the trading floors." },
    { name: "SAM",   avoid: 5, befriend: 4, combat: 4, text: "The failed tech-startup founder, convicted of defrauding investors and helping destabilize the U.S. economy in 1995 — the crash that led to a worldwide ban on A.I. research. (Turns out it's bad for business if everyone is jobless.) He's still pitching to anyone who'll listen." },
    { name: "DARIO", avoid: 5, befriend: 4, combat: 4, text: "Another failed tech-startup founder, also convicted of defrauding investors and helping destabilize the U.S. economy in 1995. He runs a clandestine A.I. lab out of the old trading pit, defying the worldwide research ban." },
  ],
  "CITY HALL": [
    { name: "MUSK", avoid: 5, befriend: 5, combat: 5, text: "The once-famous entrepreneur, inventor, and con artist. He wanted to conquer Mars, but ended up behind bars after defrauding investors and helping crash the 1995 economy. He holds court at City Hall with a small, loyal cult of followers." },
  ],
  "HOSPITAL": [
    { name: "INSANE INMATES", avoid: 5, befriend: 5, combat: 5, text: "A gang of the hospital's insane inmates has broken loose from the wards. They answer only to The Duke." },
  ],
  "POLICE HQ": [
    { name: "DEATH CULT", avoid: 5, befriend: 5, combat: 6, text: "Death-cult gang members work for The Duke, patrolling the precinct in black robes and blades." },
  ],
  "U.N.": [
    { name: "SHADOW OCCULT GANG", avoid: 6, befriend: 5, combat: 6, text: "Shadow-occult gang members work for The Duke, lurking in the assembly halls." },
  ],
  "MADISON SQ. GARDEN": [
    { name: "JOE", avoid: 5, befriend: 4, combat: 4, text: "The famous radio host and comedian. Some say he was framed for speaking the truth. He performs at Madison Square Garden to a loyal, rowdy group of comedy fans." },
  ],
  "EMPIRE STATE B.": [
    { name: "DONALD", avoid: 6, befriend: 5, combat: 5, text: "\"The Donald\" — the don of New York. Once an elected President of the U.S. and, by his own account, the greatest con man alive. Now convicted of defrauding investors and helping destabilize the U.S. economy in 1995, he runs his own gilded empire from the top of the Empire State Building." },
  ],
  "MET. MUSEUM OF ART": [
    { name: "DEMON WORSHIPERS", avoid: 6, befriend: 5, combat: 7, text: "Demon-worshipping cult members work for The Duke, performing rites among the exhibits." },
  ],
  "GUGGENHEIM MUSEUM": [
    { name: "DEMON WORSHIPERS", avoid: 5, befriend: 5, combat: 6, text: "Demon-worshipping cult members work for The Duke, performing rites in the spiral halls." },
  ],
};

function buildEncounterDeck() {
  return ENCOUNTERS.map((e, i) => ({ type: "encounter", id: `en-${i}`, ...e }));
}

/* ---------- CLUE DECK ----------
   "The President Is At" / "The Tape Is At" cards each list 3 orange locations.
   Plus: Car, Crossbow, Club, Molotov Cocktail, Map to Bridge 1-4. */
/* One triple per location: every card lists a neighbouring pair plus one random
   wildcard location. Two cards in hand then share a location far more often than
   under the old consecutive triples (simulated: ~45% match rate at 2 cards held
   vs ~24% before, ~98% vs ~88% at 4) — while still leaving non-matching draws,
   so the exchange stays something to work for. Every location appears on at least
   two President cards and two Tape cards, so coverage is guaranteed. */
function triples() {
  const locs = LOCATIONS();
  const N = locs.length;
  if (!N) return [];
  const out = [];
  for (let i = 0; i < N; i++) {
    const a = locs[i % N], b = locs[(i + 1) % N];
    const others = [];
    for (let j = 0; j < N; j++) if (j !== i % N && j !== (i + 1) % N) others.push(locs[j]);
    const w = others.length ? others[Math.floor(Math.random() * others.length)] : a;
    out.push([a, b, w]);
  }
  return out;
}
function buildClueDeck() {
  const deck = [];
  const pTriples = triples();
  const tTriples = triples(); // an independent draw for the Tape side
  pTriples.forEach((t, i) => deck.push({ type: "clue", id: `cl-p-${i}`, name: "THE PRESIDENT IS AT", group: "president-clue", locations: t }));
  tTriples.forEach((t, i) => deck.push({ type: "clue", id: `cl-t-${i}`, name: "THE TAPE IS AT", group: "tape-clue", locations: t }));
  // Car cards carry a fuel gauge: a full tank is 10 drives, but each card
  // starts part-used (1–9, never full) — every drive burns a segment and the
  // card leaves play for good when the tank is dry. Cabbie's cab is ∞.
  for (let i = 0; i < 5; i++) deck.push({ type: "clue", id: `cl-car-${i}`, name: "CAR", group: "car", gas: 1 + Math.floor(Math.random() * 9), text: "Once per turn, click the CAR card to drive straight to ANY main clue location on the board — busting through dead ends on the way. A full tank holds 10 drives; this one starts part-used — watch the meter. You may never hold more than one car card — extra car cards are discarded immediately." });
  for (let i = 0; i < 4; i++) deck.push({ type: "clue", id: `cl-xb-${i}`, name: "CROSSBOW", group: "weapon", weapon: 2, text: "Weapon card. Adds +2 to your combat die roll. Only one weapon may be used in a fight." });
  for (let i = 0; i < 4; i++) deck.push({ type: "clue", id: `cl-club-${i}`, name: "CLUB", group: "weapon", weapon: 1, text: "Weapon card. Adds +1 to your combat die roll. Only one weapon may be used in a fight." });
  for (let i = 0; i < 5; i++) deck.push({ type: "clue", id: `cl-mol-${i}`, name: "MOLOTOV COCKTAIL", group: "weapon", weapon: 3, consumable: true, text: "Weapon card. Adds +3 to your combat die roll. May only be used once and must then be discarded." });
  // One map per bridge: a map is never consumed on a successful crossing, so
  // extra copies of the same bridge were dead weight in hand.
  for (let b = 1; b <= 4; b++) deck.push({ type: "clue", id: `cl-map${b}`, name: `MAP TO BRIDGE ${b}`, group: "map", bridge: b, text: `Escape route for Bridge ${b}: stand beside it, survive the encounter, and hold this map — you cross at the start of your next turn.` });
  return deck;
}

export const DECK_GROUPS = {
  equipment: buildEquipmentDeck,
  special: buildSpecialDeck,
  encounter: buildEncounterDeck,
  clue: buildClueDeck,
};
