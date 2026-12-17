// Deutsche Phonetik- & Reim-Engine für Rap Analyse
// Unterstützt kuratierte Reime sowie automatische Reim-Findung für eigene Wörter & Mehrsilber.
window.RapRhymeEngine = (function () {
  const EXTRA_RHYME_LEXICON = [
    // Häufige deutsche Rap- & Alltagswörter für dynamisches Reim-Matching
    "Traum", "Raum", "Schaum", "Baum", "Zaum", "kaum", "Albtraum", "Zeitraum", "Weltraum", "Freiraum", "Schutzraum", "Spielraum",
    "Nacht", "Macht", "Pracht", "Wacht", "Schlacht", "Fracht", "Tracht", "acht", "sacht", "Mitternacht", "Übermacht", "Vollmacht", "Streitmacht", "Sternennacht",
    "Licht", "Sicht", "Pflicht", "Dicht", "Gesicht", "Gedicht", "Gewicht", "Gericht", "Bericht", "Verzicht", "Tageslicht", "Mondlicht", "Blaulicht", "Rampenlicht", "Gegenlicht",
    "Zeit", "Leid", "Neid", "Streit", "Kleid", "breit", "weit", "bereit", "Ewigkeit", "Einsamkeit", "Dunkelheit", "Wirklichkeit", "Vergangenheit", "Freiheit", "Wahrheit", "Klarheit", "Sicherheit", "Gerechtigkeit",
    "Herz", "Schmerz", "Scherz", "Erz", "März", "Herzschmerz", "Seelenschmerz", "Weltschmerz", "Trennungsschmerz",
    "Blut", "Mut", "Wut", "Glut", "Flut", "Hut", "gut", "Hochmut", "Übermut", "Demut", "Wehmut", "Vollblut", "Kaltblut",
    "Gold", "Sold", "hold", "gewollt", "gerollt", "Blattgold", "Raubgold", "Katzengold",
    "Geld", "Welt", "Held", "Feld", "Zelt", "stellt", "fällt", "hält", "Unterwelt", "Traumwelt", "Scheinwelt", "Nachwelt", "Umwelt", "Bargeld", "Schwarzgeld", "Kopfgeld", "Falschgeld", "Taschengeld",
    "Stadt", "blatt", "glatt", "satt", "matt", "platt", "Großstadt", "Altstadt", "Innenstadt", "Vorstadt", "Geisterstadt", "Hauptstadt", "Heimatstadt",
    "Stein", "Bein", "Schein", "Wein", "Pein", "rein", "fein", "klein", "mein", "dein", "Allein", "Edelstein", "Grabstein", "Meilenstein", "Pflasterstein", "Sonnenschein", "Mondschein", "Heiligenschein", "Geldschein",
    "Kraft", "Saft", "Haft", "Schaft", "Leidenschaft", "Wissenschaft", "Freundschaft", "Feindschaft", "Landschaft", "Botschaft", "Herrschaft", "Bruderschaft", "Nachbarschaft", "Machenschaft", "Anziehungskraft",
    "Klang", "Gang", "Drang", "Hang", "Zwang", "Rang", "Sang", "lang", "bang", "Untergang", "Sonnenaufgang", "Anfang", "Ausgang", "Durchgang", "Übergang", "Gesang", "Nachklang", "Einklang",
    "Weg", "Steg", "Beleg", "Gehege", "Ausweg", "Umweg", "Irrweg", "Heimweg", "Lebensweg", "Mittelweg",
    "Spiel", "Ziel", "Stil", "viel", "kühl", "Endspiel", "Heimspiel", "Vorspiel", "Beispiel", "Schauspiel", "Gefühl", "Bauchgefühl", "Lebensgefühl",
    "Wind", "Kind", "blind", "geschwind", "Rückenwind", "Gegenwind", "Fahrtwind", "Wirbelwind", "Wunderkind", "Straßenkind", "Sorgenkind",
    "Feuer", "teuer", "Steuer", "Scheuer", "Ungeheuer", "Abenteuer", "Lagerfeuer", "Leuchtfeuer", "Kreuzfeuer",
    "Meer", "Heer", "leer", "schwer", "sehr", "mehr", "Wehr", "Lichtermeer", "Häusermeer", "Gegenwehr", "Rückkehr", "Heimkehr", "Verkehr",
    "Sturm", "Turm", "Wurm", "Schneesturm", "Sandsturm", "Feuersturm", "Ansturm", "Uhrturm", "Wachturm", "Elfenbeinturm",
    "Schlaf", "Schaf", "brav", "straf", "Tiefschlaf", "Halbschlaf", "Dornröschenschlaf", "Winterschlaf",
    "Krieg", "Sieg", "Stieg", "Zieg", "Weltkrieg", "Bürgerkrieg", "Kleinkrieg", "Triumphzug", "Etappensieg", "Durchmarsch",
    "Rausch", "Tausch", "Plausch", "Bausch", "Blutrausch", "Goldrausch", "Geschwindigkeitsrausch", "Kaufrausch", "Farbenrausch",
    "Flug", "Zug", "Trug", "Brug", "Krug", "klug", "genug", "Höhenflug", "Tiefflug", "Rundflug", "Betrug", "Selbstbetrug", "Atemzug", "Schachzug", "Siegeszug",
    "Blick", "Glück", "Stück", "Trick", "Klick", "zurück", "Augenblick", "Rückblick", "Ausblick", "Durchblick", "Weitblick", "Meisterstück", "Kunststück", "Genick", "Geschick",
    "Wort", "Ort", "Mord", "Nord", "Bord", "fort", "dort", "Stichwort", "Passwort", "Fremdwort", "Schlagwort", "Antwort", "Tatort", "Zufluchtsort", "Rekord", "Akkord", "Rufmord",
    "Lauf", "Kauf", "Rauf", "Tauf", "Ablauf", "Verlauf", "Anlauf", "Kreislauf", "Wettlauf", "Dauerlauf", "Ausverkauf", "Leerlauf",
    "Spur", "Schwur", "Flur", "Uhr", "pur", "nur", "Natur", "Kultur", "Struktur", "Figur", "Signatur", "Temperatur", "Diktatur", "Zensur", "Blutspur", "Bremsspur",
    "Sinn", "Gewinn", "Beginn", "Kinn", "drin", "hin", "Wahnsinn", "Unsinn", "Leichtsinn", "Eigensinn", "Scharfsinn", "Tiefsinn", "Neubeginn", "Hauptgewinn",
    "Ton", "Lohn", "Thron", "Hohn", "Sohn", "schon", "Krone", "Zone", "Drohne", "Klon", "Mikrofon", "Megafon", "Klingelton", "Unterton", "Halbton", "Beton", "Karton", "Station", "Vision", "Mission", "Illusion", "Explosion", "Dimension", "Generation", "Revolution", "Emotion", "Tradition", "Position", "Ambition",
    "Haus", "Maus", "Raus", "Aus", "Braus", "Graus", "Hochhaus", "Glashaus", "Penthouse", "Krankenhaus", "Gefängnis", "Applaus", "Schmaus", "Zuhause", "Pause",
    "Block", "Schock", "Rock", "Stock", "Bock", "Glock", "Ghettoblock", "Wohnblock", "Kulturschock", "Stromschock", "Hitzeschock", "Eisenblock",
    "Takt", "Pakt", "Akt", "Fakt", "nackt", "exakt", "kompakt", "intakt", "Auftakt", "Halbtakt", "Kontakt", "Kontrakt", "Artefakt", "Abstrakt", "Extrakt",
    "Beat", "Lied", "Glied", "Schmied", "zieht", "sieht", "flieht", "geschieht", "Unterschied", "Abschied", "Straßenlied", "Wiegenlied", "Gebiet", "Kredit", "Profit", "Granit", "Dynamit", "Satellit",
    "Flow", "Show", "Pro", "roh", "froh", "wo", "so", "Niveau", "Studio", "Radio", "Szenario", "Risiko", "Domino", "Kino", "Casino", "Adrenalin", "Benzin", "Berlin", "Disziplin", "Medizin", "Koffein", "Nikotin", "Ruine", "Maschine", "Lawine", "Routine", "Kabine", "Vitrine",
    "Leben", "Geben", "Streben", "Beben", "Schweben", "Weben", "Heben", "Nachtleben", "Überleben", "Erdbeben", "Widerstreben", "Vergeben", "Daneben",
    "Fallen", "Hallen", "Knallen", "Krallen", "Schallen", "Prallen", "Gefallen", "Verfallen", "Auffallen", "Rückfall", "Zufall", "Unfall", "Notfall", "Ernstfall", "Überfall", "Wasserfall", "Knall", "Schall", "Kristall", "Metall", "Intervall",
    "Rennen", "Brennen", "Kennen", "Nennen", "Trennen", "Erkennen", "Verbrennen", "Entbrennen", "Anerkennen", "Wettrennen", "Ausbrennen",
    "Fliegen", "Siegen", "Liegen", "Biegen", "Kriegen", "Wiegen", "Überfliegen", "Besiegen", "Unterliegen", "Abheben", "Durchbiegen",
    "Kälte", "Härte", "Fährte", "Wärme", "Schwärme", "Lärm", "Alarm", "Schwarm", "Arm", "warm",
    "Schatten", "Matten", "Ratten", "Platten", "glatten", "satten", "Halbschatten", "Kernschatten", "Windschatten", "Schlagschatten",
    "Spiegel", "Siegel", "Riegel", "Ziegel", "Hügel", "Flügel", "Zügel", "Prügel", "Rückspiegel", "Zerrspiegel", "Wasserspiegel", "Meeresspiegel", "Engelsflügel",
    "Krone", "Zone", "Throne", "Drohne", "Bohne", "ohne", "Ikone", "Kanone", "Patrone", "Schablone", "Hormone", "Dämonen", "Millionen", "Emotionen", "Illusionen", "Visionen", "Dimensionen", "Stationen", "Nationen", "Sektionen",
    "Stern", "Kern", "fern", "gern", "Lern", "Polarstern", "Abendstern", "Morgenstern", "Fixstern", "Konzern", "Modern", "Laterne", "Ferne", "Moderne", "Kaserne", "Taverne",
    "Stimme", "Flamme", "Grimme", "Klimme", "Schwimme", "Dämme", "Kämme", "Stämme", "Stichflamme", "Sparflamme", "Innere Stimme",
    "Welle", "Quelle", "Stelle", "Zelle", "Hölle", "Schelle", "Schwelle", "schnelle", "helle", "Schallwelle", "Hitzewelle", "Flutwelle", "Lichtquelle", "Baustelle", "Schnittstelle", "Gefängniszelle",
    "Kette", "Wette", "Rette", "Stätte", "Bette", "Goldkette", "Eiskette", "Menschenkette", "Gedankenkette", "Bergkette", "Silhouette", "Kassette", "Palette", "Rakete", "Planeten", "Kometen", "Propheten", "Magneten", "Tapeten", "Athleten",
    "Maske", "Flasche", "Tasche", "Asche", "Lasche", "Gasmaske", "Totenmaske", "Schlafmaske", "Fassade", "Blockade", "Kaskade", "Ballade", "Parade", "Granate", "Pirate", "Karate", "Tomate", "Debatte",
    "System", "Problem", "Extrem", "bequem", "Emblem", "Theorem", "Ökosystem", "Nervensystem", "Sonnensystem", "Immunsystem", "Luxusproblem",
    "Energie", "Strategie", "Fantasie", "Melodie", "Harmonie", "Sympathie", "Nostalgie", "Ironie", "Euphorie", "Theorie", "Utopie", "Dystopie", "Chemie", "Magie", "Genie", "Poesie", "Therapie", "Paranoia", "Anarchie", "Monarchie", "Hierarchie", "Sinfonie", "Biologie", "Technologie", "Psychologie", "Philosophie", "Mythologie", "Ideologie",
    "Realität", "Qualität", "Identität", "Loyalität", "Mentalität", "Brutalität", "Normalität", "Kreativität", "Intensität", "Priorität", "Autorität", "Gravität", "Aktivität", "Naivität", "Kapazität", "Elektrizität", "Stabilität", "Flexibilität",
    "Moment", "Talent", "Akzent", "Prozent", "Patent", "Fragment", "Fundament", "Instrument", "Monument", "Dokument", "Experiment", "Element", "Kompliment", "Argument", "Temperament", "Firmament", "Kontinent", "Präsident", "Dissident",
    "Horizont", "Front", "betont", "gewohnt", "belohnt", "verschont", "gekrönt", "versöhnt", "verwöhnt",
    "Diamant", "Brillant", "Elefant", "Gigant", "Markant", "Brisant", "Relevant", "Elegant", "Arrogant", "Ignorant", "Tolerant", "Amüsant", "Konstant", "Riskant", "Bekannt", "Verbrannt", "Verwandt", "Verstand", "Widerstand", "Stillstand", "Zustand", "Aufstand", "Abstand", "Vorstand", "Notstand", "Wohlstand", "Ausland", "Neuland", "Festland", "Flugsand", "Treibsand"
  ];

  // Normalisiere deutsches Wort für phonetischen Reimvergleich
  function phoneticNormalize(raw) {
    let w = (raw || "").toLowerCase().trim();
    w = w.replace(/[^a-zäöüß]/g, "");
    w = w
      .replace(/ß/g, "ss")
      .replace(/äu/g, "eu")
      .replace(/ai/g, "ei")
      .replace(/ph/g, "f")
      .replace(/ck/g, "k")
      .replace(/tz/g, "z")
      .replace(/dt/g, "t")
      .replace(/qu/g, "kw")
      .replace(/v/g, "f")
      .replace(/y/g, "ü")
      .replace(/ie/g, "ii")
      .replace(/([aeiouäöü])h(?![aeiouäöü])/g, "$1")
      .replace(/([bcdfgklmnprstz])\1/g, "$1");
    return w;
  }

  // Extrahiere Vokalkerne & Endung (Rime)
  const VOWEL_GROUPS = /(eu|ei|au|ii|[aeiouäöü])/g;

  function extractRhymeTail(word) {
    const p = phoneticNormalize(word);
    const matches = [...p.matchAll(VOWEL_GROUPS)];
    if (!matches.length) return { tail: p.slice(-3), vowels: [], lastVowel: "" };

    // Bei typischen deutschen Endungen (-en, -er, -el, -e, -ig) die vorletzte Silbe als betonten Reimkern nehmen
    const unaccentedEnd = /(en|er|el|em|es|e|ig|ich|ung|heit|keit|schaft)$/;
    let idx = matches.length - 1;
    if (matches.length >= 2 && unaccentedEnd.test(p)) {
      idx = matches.length - 2;
    }
    const tail = p.slice(matches[idx].index);
    const vowels = matches.map(m => m[0]);
    const lastTwoVowels = vowels.slice(-2).join("-");
    return {
      tail,
      lastVowel: matches[idx][0],
      lastTwoVowels,
      syllables: matches.length
    };
  }

  function countSyllables(word) {
    const p = phoneticNormalize(word);
    const matches = p.match(VOWEL_GROUPS);
    return matches ? matches.length : 1;
  }

  // Dynamische Reimsuche über alle bekannten Wörter + Lexikon
  function findRhymesFor(targetWord, allPoolWords) {
    const cleanTarget = (targetWord || "").trim();
    if (!cleanTarget) return { pure: [], multi: [], slant: [] };

    const targetLower = cleanTarget.toLowerCase();
    const tInfo = extractRhymeTail(cleanTarget);
    const seen = new Set([targetLower]);

    const candidates = new Set(EXTRA_RHYME_LEXICON);
    if (Array.isArray(allPoolWords)) {
      for (const item of allPoolWords) {
        if (item && item.word) candidates.add(item.word);
      }
    }

    const pure = [];
    const multi = [];
    const slant = [];

    for (const cand of candidates) {
      const cLower = cand.toLowerCase();
      if (seen.has(cLower)) continue;
      if (cLower === targetLower) continue;

      const cInfo = extractRhymeTail(cand);
      const isCompound = cLower.endsWith(targetLower) && cLower.length > targetLower.length + 1;

      if (cInfo.tail === tInfo.tail && tInfo.tail.length >= 2) {
        seen.add(cLower);
        if (isCompound || countSyllables(cand) >= Math.max(3, tInfo.syllables + 1)) {
          multi.push(cand);
        } else {
          pure.push(cand);
        }
      } else if (
        tInfo.syllables >= 2 &&
        cInfo.syllables >= 2 &&
        cInfo.lastTwoVowels === tInfo.lastTwoVowels &&
        cInfo.lastTwoVowels.length >= 3
      ) {
        seen.add(cLower);
        multi.push(cand);
      } else if (
        tInfo.tail.length >= 2 &&
        cInfo.lastVowel === tInfo.lastVowel &&
        cInfo.tail.slice(-1) === tInfo.tail.slice(-1)
      ) {
        seen.add(cLower);
        slant.push(cand);
      }
    }

    return {
      pure: pure.slice(0, 6),
      multi: multi.slice(0, 5),
      slant: slant.slice(0, 5)
    };
  }

  // Kombiniere kuratierte Reime eines Wortes mit dynamisch gefundenen Reimen
  function getRhymes(wordEntry, allPoolWords) {
    const curated = (wordEntry && wordEntry.rhymes) || {};
    const generated = findRhymesFor(wordEntry.word, allPoolWords);

    const mergeUnique = (a = [], b = [], max = 6) => {
      const out = [];
      const set = new Set([wordEntry.word.toLowerCase()]);
      for (const w of [...a, ...b]) {
        const key = String(w).trim().toLowerCase();
        if (!key || set.has(key)) continue;
        set.add(key);
        out.push(String(w).trim());
        if (out.length >= max) break;
      }
      return out;
    };

    return {
      pure: mergeUnique(curated.pure, generated.pure, 6),
      multi: mergeUnique(curated.multi, generated.multi, 5),
      slant: mergeUnique(curated.slant, generated.slant, 5)
    };
  }

  // Deutsche Sprach-Erkennungs-Normalisierung für Modus 1 (Wort bleibt)
  function normalizeSpeech(str) {
    return (str || "")
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    const curr = new Array(b.length + 1);
    for (let i = 1; i <= a.length; i++) {
      curr[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
    }
    return prev[b.length];
  }

  // Prüft, ob das Zielwort in einem erkannten Transkript ausgesprochen wurde
  // Unterstützt exakte Treffer, Flexionen/Plural (z. B. Traum -> Träume/Traums), zusammengesetzte Wörter & leichte Phonetik-Toleranz
  function matchesSpokenWord(transcript, targetWord) {
    const normT = normalizeSpeech(transcript);
    const normW = normalizeSpeech(targetWord);
    if (!normT || !normW) return false;

    // 1. Direkter Substring-Match bei Wörtern >= 4 Zeichen (erkennt z. B. "Albtraum" oder "Träumen" bei "Traum")
    if (normW.length >= 4 && normT.includes(normW)) return true;

    // Umlaut-Stamm für Plural (Traum -> Traeum, Nacht -> Naecht, Haus -> Haeus, Kraft -> Kraeft, Hand -> Haend)
    const stemVariants = [normW];
    if (normW.length >= 4) {
      stemVariants.push(
        normW.replace(/a(?!e)/, "ae"),
        normW.replace(/o(?!e)/, "oe"),
        normW.replace(/u(?!e)/, "ue")
      );
      if (normW.endsWith("e") || normW.endsWith("n") || normW.endsWith("s")) {
        stemVariants.push(normW.slice(0, -1));
      }
    }

    const spokenTokens = normT.split(" ");
    for (const token of spokenTokens) {
      if (!token) continue;
      if (token === normW) return true;
      for (const v of stemVariants) {
        if (v.length >= 4 && (token.startsWith(v) || token.includes(v))) return true;
      }
      // Phonetische Toleranz (max 1 Tipp-/Hörfehler ab 5 Zeichen, max 2 ab 9 Zeichen)
      if (normW.length >= 5) {
        const maxDist = normW.length >= 9 ? 2 : 1;
        if (Math.abs(token.length - normW.length) <= maxDist && levenshtein(token, normW) <= maxDist) {
          return true;
        }
      }
    }
    return false;
  }

  return {
    getRhymes,
    findRhymesFor,
    matchesSpokenWord,
    normalizeSpeech,
    countSyllables
  };
})();
