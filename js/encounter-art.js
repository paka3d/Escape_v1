/* ============================================================
   ESCAPE FROM NEW YORK — encounter modal artwork mapping
   Two asset folders feed the encounter modal:
     assets/Gen_renders_Locations_FPO/  location renders — shown (with the
                                        title-screen left + bottom fade) on the
                                        orange / location tile they depict
     assets/Encounter_FPO_Art/          character art — shown much smaller,
                                        below the location render, slightly
                                        overlapping it
   Lookup keys are the encounter card name / board location name, normalized
   (lowercased, non-alphanumerics stripped — same idea as board.js). When new
   art lands, add its line to the table below; anything not listed (or whose
   file is missing) simply never shows and the modal falls back to text-only.
   ============================================================ */

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/* Location renders — keyed by the board's canonical location names (board.js). */
const LOCATION_ART = {
  [norm("N.Y.S.E.")]:            "assets/Gen_renders_Locations_FPO/NYSE.png",
  [norm("CITY HALL")]:           "assets/Gen_renders_Locations_FPO/City Hall.png",
  [norm("HOSPITAL")]:            "assets/Gen_renders_Locations_FPO/Bellview_Hospital.png",
  [norm("POLICE HQ")]:           "assets/Gen_renders_Locations_FPO/Police_HQ.png",
  [norm("MADISON SQ. GARDEN")]:  "assets/Gen_renders_Locations_FPO/Madison SQ Gardens.png",
  [norm("EAST SIDE")]:           "assets/Gen_renders_Locations_FPO/East Side.png",
  [norm("GRAND CENTRAL")]:       "assets/Gen_renders_Locations_FPO/Grand Central.png",
  [norm("LINCOLN CENTER")]:      "assets/Gen_renders_Locations_FPO/Lincoln Center.png",
  [norm("COLISEUM")]:            "assets/Gen_renders_Locations_FPO/Coliseum.png",
  [norm("MET. MUSEUM OF ART")]:  "assets/Gen_renders_Locations_FPO/Museum.png",
};

/* Character art — keyed by encounter card name. */
const CHARACTER_ART = {
  [norm("DARIO")]:        "assets/Encounter_FPO_Art/dario2_PC.PNG",
  [norm("SAM")]:          "assets/Encounter_FPO_Art/sam2_PC.PNG",
  [norm("MUSK")]:         "assets/Encounter_FPO_Art/Musk_PC.PNG",
  [norm("DONALD")]:                  "assets/Encounter_FPO_Art/Donald_PC.PNG",
  [norm("RIVAL STREET GANGS (THE DON)")]: "assets/Encounter_FPO_Art/Donald_PC.PNG",
  [norm("JOE")]:                     "assets/Encounter_FPO_Art/Joe_PC.PNG",
  [norm("ROOFTOP GANG")]: "assets/Encounter_FPO_Art/Rooftop Snipers.PNG",
  // The four remaining gang renders (Armed Thugs / Thugs / Thugs_2 /
  // Dukes private army) are intentionally unmapped for now — tell me which
  // encounter card each belongs to and it's a one-line addition here.
};

export function locationArt(name) { return LOCATION_ART[norm(name)] || null; }
export function characterArt(name) { return CHARACTER_ART[norm(name)] || null; }