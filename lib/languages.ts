/**
 * WeLingo Global Language Capability Registry.
 *
 * Designed for 100+ global languages across Africa, Europe, Asia, the Middle East,
 * the Americas, and Oceania without hardcoding the UI to a regional subset.
 *
 * Separates:
 * - Application code (`code`) & regional locale (`locale`, e.g. `sw-TZ`)
 * - ISO 639-1 code (`isoCode`)
 * - Dedicated OpenAI `/v1/realtime/translations` output code (`dedicatedTranslateCode`),
 *   strictly limited to the 13 target languages officially documented for
 *   `gpt-realtime-translate`: en, es, pt, fr, de, it, ru, zh, ja, ko, hi, id, vi.
 * - Fallback Realtime model candidacy (`gpt-realtime-2.1-mini` / `gpt-realtime-2.1`)
 *   for languages outside the 13 dedicated targets (including Tanzanian Kiswahili
 *   and Arabic), which require explicit validation before production output enablement.
 */

export type LanguageRegion =
  | "africa"
  | "europe"
  | "asia"
  | "middle_east"
  | "americas"
  | "oceania";

export type VoiceStyle = "natural" | "warm" | "clear";

export type OpenAIModelRole =
  | "primary_translate"
  | "fallback_mini"
  | "fallback_quality";

export type OutputSupportTier =
  | "dedicated"
  | "fallback_priority"
  | "fallback_candidate";

export type LanguageInfo = {
  /** Canonical WeLingo language code stored on profiles & rooms. */
  code: string;
  /** ISO 639-1 (or 639-3 where needed) base code. */
  isoCode: string;
  /** Regional BCP-47 locale (e.g. `sw-TZ`, `en-US`, `zh-CN`). */
  locale: string;
  /** Language name in its native script. */
  nativeName: string;
  /** English display name (with dialect cue where critical). */
  englishName: string;
  /** Geographic region for global discovery & filtering. */
  region: LanguageRegion;
  /** Right-to-left writing direction. */
  rtl: boolean;
  /** Supported as spoken input (OpenAI supports 70+ input languages with auto-detect). */
  sourceSpeechSupported: boolean;
  /**
   * Exact language code accepted by OpenAI `/v1/realtime/translations`
   * (`gpt-realtime-translate`) for audio output, or `null` when unsupported by
   * the dedicated translation model.
   */
  dedicatedTranslateCode: string | null;
  /** Classification for backend model routing. */
  outputTier: OutputSupportTier;
  /** Ordered OpenAI model roles compatible with generating audio in this language. */
  compatibleModels: readonly OpenAIModelRole[];
  /**
   * Whether output speech generation is officially verified out of the box
   * (true for the 13 `gpt-realtime-translate` targets; false for fallback-only
   * targets until evaluated and enabled by administrators).
   */
  verifiedOutputByDefault: boolean;
  /** Whether this language is featured near the top of quick discovery. */
  featured?: boolean;
  /** Regional/dialect instructions hint for fallback Realtime interpreter sessions. */
  dialectGuidance?: string;
  /** Extra search terms (English/local aliases, country names). */
  aliases: readonly string[];
  /** Short natural greeting for diagnostic preview/QA. */
  sampleGreeting: string;
};

/**
 * The 13 target output languages officially supported by OpenAI's
 * `gpt-realtime-translate` (`/v1/realtime/translations`).
 */
export const DEDICATED_TRANSLATE_OUTPUT_CODES = [
  "en",
  "es",
  "pt",
  "fr",
  "de",
  "it",
  "ru",
  "zh",
  "ja",
  "ko",
  "hi",
  "id",
  "vi",
] as const;

export type DedicatedTranslateOutputCode =
  (typeof DEDICATED_TRANSLATE_OUTPUT_CODES)[number];

const DEDICATED_SET = new Set<string>(DEDICATED_TRANSLATE_OUTPUT_CODES);

function defineLang(
  entry: Omit<
    LanguageInfo,
    | "sourceSpeechSupported"
    | "dedicatedTranslateCode"
    | "outputTier"
    | "compatibleModels"
    | "verifiedOutputByDefault"
  > & {
    sourceSpeechSupported?: boolean;
    priorityFallback?: boolean;
  }
): LanguageInfo {
  const isDedicated = DEDICATED_SET.has(entry.isoCode);
  return {
    code: entry.code,
    isoCode: entry.isoCode,
    locale: entry.locale,
    nativeName: entry.nativeName,
    englishName: entry.englishName,
    region: entry.region,
    rtl: entry.rtl,
    featured: entry.featured,
    dialectGuidance: entry.dialectGuidance,
    aliases: entry.aliases,
    sampleGreeting: entry.sampleGreeting,
    sourceSpeechSupported: entry.sourceSpeechSupported ?? true,
    dedicatedTranslateCode: isDedicated ? entry.isoCode : null,
    outputTier: isDedicated
      ? "dedicated"
      : entry.priorityFallback
      ? "fallback_priority"
      : "fallback_candidate",
    compatibleModels: isDedicated
      ? ["primary_translate", "fallback_mini", "fallback_quality"]
      : ["fallback_mini", "fallback_quality"],
    verifiedOutputByDefault: isDedicated,
  };
}

export const GLOBAL_LANGUAGES: readonly LanguageInfo[] = [
  // Priority & Featured Global Languages
  defineLang({
    code: "sw",
    isoCode: "sw",
    locale: "sw-TZ",
    nativeName: "Kiswahili",
    englishName: "Swahili (Tanzania)",
    region: "africa",
    rtl: false,
    featured: true,
    priorityFallback: true,
    dialectGuidance:
      "Use natural contemporary Tanzanian Kiswahili (sw-TZ) rather than literal word-for-word translation.",
    aliases: ["swahili", "kiswahili", "tanzania", "kenya", "east africa", "sw-tz"],
    sampleGreeting: "Habari, karibu kwenye mazungumzo ya WeLingo.",
  }),
  defineLang({
    code: "en",
    isoCode: "en",
    locale: "en-US",
    nativeName: "English",
    englishName: "English",
    region: "americas",
    rtl: false,
    featured: true,
    aliases: ["english", "uk", "us", "international"],
    sampleGreeting: "Hello, welcome to WeLingo.",
  }),
  defineLang({
    code: "fr",
    isoCode: "fr",
    locale: "fr-FR",
    nativeName: "Français",
    englishName: "French",
    region: "europe",
    rtl: false,
    featured: true,
    aliases: ["french", "francais", "france", "senegal", "congo", "canada"],
    sampleGreeting: "Bonjour, bienvenue sur WeLingo.",
  }),
  defineLang({
    code: "ar",
    isoCode: "ar",
    locale: "ar-SA",
    nativeName: "العربية",
    englishName: "Arabic",
    region: "middle_east",
    rtl: true,
    featured: true,
    priorityFallback: true,
    dialectGuidance:
      "Use clear, natural Modern Standard Arabic understood across the Middle East and North Africa.",
    aliases: ["arabic", "arabiya", "egypt", "uae", "saudi", "morocco", "oman"],
    sampleGreeting: "مرحبًا، أهلاً بك في WeLingo.",
  }),
  defineLang({
    code: "pt",
    isoCode: "pt",
    locale: "pt-PT",
    nativeName: "Português",
    englishName: "Portuguese",
    region: "europe",
    rtl: false,
    featured: true,
    aliases: ["portuguese", "portugues", "brazil", "angola", "mozambique", "portugal"],
    sampleGreeting: "Olá, bem-vindo ao WeLingo.",
  }),
  defineLang({
    code: "zh",
    isoCode: "zh",
    locale: "zh-CN",
    nativeName: "中文",
    englishName: "Mandarin Chinese",
    region: "asia",
    rtl: false,
    featured: true,
    aliases: ["chinese", "mandarin", "putonghua", "china", "zhongwen"],
    sampleGreeting: "你好，欢迎使用 WeLingo。",
  }),
  defineLang({
    code: "es",
    isoCode: "es",
    locale: "es-ES",
    nativeName: "Español",
    englishName: "Spanish",
    region: "americas",
    rtl: false,
    featured: true,
    aliases: ["spanish", "espanol", "spain", "mexico", "latin america"],
    sampleGreeting: "Hola, bienvenido a WeLingo.",
  }),
  defineLang({
    code: "de",
    isoCode: "de",
    locale: "de-DE",
    nativeName: "Deutsch",
    englishName: "German",
    region: "europe",
    rtl: false,
    featured: true,
    aliases: ["german", "deutsch", "germany", "austria", "switzerland"],
    sampleGreeting: "Hallo, willkommen bei WeLingo.",
  }),
  defineLang({
    code: "it",
    isoCode: "it",
    locale: "it-IT",
    nativeName: "Italiano",
    englishName: "Italian",
    region: "europe",
    rtl: false,
    aliases: ["italian", "italiano", "italy"],
    sampleGreeting: "Ciao, benvenuto su WeLingo.",
  }),
  defineLang({
    code: "ru",
    isoCode: "ru",
    locale: "ru-RU",
    nativeName: "Русский",
    englishName: "Russian",
    region: "europe",
    rtl: false,
    aliases: ["russian", "russkiy", "russia"],
    sampleGreeting: "Здравствуйте, добро пожаловать в WeLingo.",
  }),
  defineLang({
    code: "ja",
    isoCode: "ja",
    locale: "ja-JP",
    nativeName: "日本語",
    englishName: "Japanese",
    region: "asia",
    rtl: false,
    featured: true,
    aliases: ["japanese", "nihongo", "japan"],
    sampleGreeting: "こんにちは、WeLingoへようこそ。",
  }),
  defineLang({
    code: "ko",
    isoCode: "ko",
    locale: "ko-KR",
    nativeName: "한국어",
    englishName: "Korean",
    region: "asia",
    rtl: false,
    aliases: ["korean", "hangul", "korea"],
    sampleGreeting: "안녕하세요, WeLingo에 오신 것을 환영합니다.",
  }),
  defineLang({
    code: "hi",
    isoCode: "hi",
    locale: "hi-IN",
    nativeName: "हिन्दी",
    englishName: "Hindi",
    region: "asia",
    rtl: false,
    featured: true,
    aliases: ["hindi", "india", "hindustani"],
    sampleGreeting: "नमस्ते, WeLingo में आपका स्वागत है।",
  }),
  defineLang({
    code: "id",
    isoCode: "id",
    locale: "id-ID",
    nativeName: "Bahasa Indonesia",
    englishName: "Indonesian",
    region: "asia",
    rtl: false,
    aliases: ["indonesian", "bahasa", "indonesia"],
    sampleGreeting: "Halo, selamat datang di WeLingo.",
  }),
  defineLang({
    code: "vi",
    isoCode: "vi",
    locale: "vi-VN",
    nativeName: "Tiếng Việt",
    englishName: "Vietnamese",
    region: "asia",
    rtl: false,
    aliases: ["vietnamese", "vietnam", "tieng viet"],
    sampleGreeting: "Xin chào, chào mừng bạn đến với WeLingo.",
  }),

  // Africa (Fallback Realtime evaluation & regional expansion)
  defineLang({
    code: "am",
    isoCode: "am",
    locale: "am-ET",
    nativeName: "አማርኛ",
    englishName: "Amharic",
    region: "africa",
    rtl: false,
    priorityFallback: true,
    aliases: ["amharic", "ethiopia"],
    sampleGreeting: "ሰላም፣ ወደ WeLingo እንኳን ደህና መጡ።",
  }),
  defineLang({
    code: "yo",
    isoCode: "yo",
    locale: "yo-NG",
    nativeName: "Yorùbá",
    englishName: "Yoruba",
    region: "africa",
    rtl: false,
    aliases: ["yoruba", "nigeria", "west africa"],
    sampleGreeting: "Ẹ káàbọ̀ sí WeLingo.",
  }),
  defineLang({
    code: "ha",
    isoCode: "ha",
    locale: "ha-NG",
    nativeName: "Hausa",
    englishName: "Hausa",
    region: "africa",
    rtl: false,
    aliases: ["hausa", "nigeria", "niger", "ghana"],
    sampleGreeting: "Sannu, maraba da zuwa WeLingo.",
  }),
  defineLang({
    code: "ig",
    isoCode: "ig",
    locale: "ig-NG",
    nativeName: "Igbo",
    englishName: "Igbo",
    region: "africa",
    rtl: false,
    aliases: ["igbo", "nigeria"],
    sampleGreeting: "Nnọọ na WeLingo.",
  }),
  defineLang({
    code: "zu",
    isoCode: "zu",
    locale: "zu-ZA",
    nativeName: "isiZulu",
    englishName: "Zulu",
    region: "africa",
    rtl: false,
    aliases: ["zulu", "isizulu", "south africa"],
    sampleGreeting: "Sawubona, siyakwamukela ku-WeLingo.",
  }),
  defineLang({
    code: "xh",
    isoCode: "xh",
    locale: "xh-ZA",
    nativeName: "isiXhosa",
    englishName: "Xhosa",
    region: "africa",
    rtl: false,
    aliases: ["xhosa", "isixhosa", "south africa"],
    sampleGreeting: "Molo, wamkelekile ku-WeLingo.",
  }),
  defineLang({
    code: "so",
    isoCode: "so",
    locale: "so-SO",
    nativeName: "Soomaali",
    englishName: "Somali",
    region: "africa",
    rtl: false,
    aliases: ["somali", "somalia", "horn of africa"],
    sampleGreeting: "Salaan, ku soo dhawoow WeLingo.",
  }),
  defineLang({
    code: "rw",
    isoCode: "rw",
    locale: "rw-RW",
    nativeName: "Ikinyarwanda",
    englishName: "Kinyarwanda",
    region: "africa",
    rtl: false,
    aliases: ["kinyarwanda", "rwanda"],
    sampleGreeting: "Muraho, murakaza neza kuri WeLingo.",
  }),
  defineLang({
    code: "lg",
    isoCode: "lg",
    locale: "lg-UG",
    nativeName: "Luganda",
    englishName: "Luganda",
    region: "africa",
    rtl: false,
    aliases: ["luganda", "ganda", "uganda"],
    sampleGreeting: "Oli otya, tukwaniriza ku WeLingo.",
  }),
  defineLang({
    code: "sn",
    isoCode: "sn",
    locale: "sn-ZW",
    nativeName: "chiShona",
    englishName: "Shona",
    region: "africa",
    rtl: false,
    aliases: ["shona", "zimbabwe"],
    sampleGreeting: "Mhoro, tinokugamuchira paWeLingo.",
  }),
  defineLang({
    code: "ny",
    isoCode: "ny",
    locale: "ny-MW",
    nativeName: "Chichewa",
    englishName: "Chichewa",
    region: "africa",
    rtl: false,
    aliases: ["chichewa", "nyanja", "malawi", "zambia"],
    sampleGreeting: "Moni, takulandirani pa WeLingo.",
  }),
  defineLang({
    code: "af",
    isoCode: "af",
    locale: "af-ZA",
    nativeName: "Afrikaans",
    englishName: "Afrikaans",
    region: "africa",
    rtl: false,
    aliases: ["afrikaans", "south africa", "namibia"],
    sampleGreeting: "Hallo, welkom by WeLingo.",
  }),

  // Europe
  defineLang({
    code: "nl",
    isoCode: "nl",
    locale: "nl-NL",
    nativeName: "Nederlands",
    englishName: "Dutch",
    region: "europe",
    rtl: false,
    aliases: ["dutch", "nederlands", "netherlands", "belgium"],
    sampleGreeting: "Hallo, welkom bij WeLingo.",
  }),
  defineLang({
    code: "pl",
    isoCode: "pl",
    locale: "pl-PL",
    nativeName: "Polski",
    englishName: "Polish",
    region: "europe",
    rtl: false,
    aliases: ["polish", "polski", "poland"],
    sampleGreeting: "Cześć, witamy w WeLingo.",
  }),
  defineLang({
    code: "sv",
    isoCode: "sv",
    locale: "sv-SE",
    nativeName: "Svenska",
    englishName: "Swedish",
    region: "europe",
    rtl: false,
    aliases: ["swedish", "svenska", "sweden"],
    sampleGreeting: "Hej, välkommen till WeLingo.",
  }),
  defineLang({
    code: "no",
    isoCode: "no",
    locale: "nb-NO",
    nativeName: "Norsk",
    englishName: "Norwegian",
    region: "europe",
    rtl: false,
    aliases: ["norwegian", "norsk", "norway"],
    sampleGreeting: "Hei, velkommen til WeLingo.",
  }),
  defineLang({
    code: "da",
    isoCode: "da",
    locale: "da-DK",
    nativeName: "Dansk",
    englishName: "Danish",
    region: "europe",
    rtl: false,
    aliases: ["danish", "dansk", "denmark"],
    sampleGreeting: "Hej, velkommen til WeLingo.",
  }),
  defineLang({
    code: "fi",
    isoCode: "fi",
    locale: "fi-FI",
    nativeName: "Suomi",
    englishName: "Finnish",
    region: "europe",
    rtl: false,
    aliases: ["finnish", "suomi", "finland"],
    sampleGreeting: "Hei, tervetuloa WeLingoon.",
  }),
  defineLang({
    code: "cs",
    isoCode: "cs",
    locale: "cs-CZ",
    nativeName: "Čeština",
    englishName: "Czech",
    region: "europe",
    rtl: false,
    aliases: ["czech", "cestina", "czechia"],
    sampleGreeting: "Ahoj, vítejte ve WeLingo.",
  }),
  defineLang({
    code: "el",
    isoCode: "el",
    locale: "el-GR",
    nativeName: "Ελληνικά",
    englishName: "Greek",
    region: "europe",
    rtl: false,
    aliases: ["greek", "ellinika", "greece"],
    sampleGreeting: "Γεια σας, καλώς ήρθατε στο WeLingo.",
  }),
  defineLang({
    code: "ro",
    isoCode: "ro",
    locale: "ro-RO",
    nativeName: "Română",
    englishName: "Romanian",
    region: "europe",
    rtl: false,
    aliases: ["romanian", "romana", "romania"],
    sampleGreeting: "Bună, bine ați venit la WeLingo.",
  }),
  defineLang({
    code: "hu",
    isoCode: "hu",
    locale: "hu-HU",
    nativeName: "Magyar",
    englishName: "Hungarian",
    region: "europe",
    rtl: false,
    aliases: ["hungarian", "magyar", "hungary"],
    sampleGreeting: "Szia, üdvözöljük a WeLingo-ban.",
  }),
  defineLang({
    code: "uk",
    isoCode: "uk",
    locale: "uk-UA",
    nativeName: "Українська",
    englishName: "Ukrainian",
    region: "europe",
    rtl: false,
    aliases: ["ukrainian", "ukraine"],
    sampleGreeting: "Привіт, ласкаво просимо до WeLingo.",
  }),
  defineLang({
    code: "ca",
    isoCode: "ca",
    locale: "ca-ES",
    nativeName: "Català",
    englishName: "Catalan",
    region: "europe",
    rtl: false,
    aliases: ["catalan", "catala", "barcelona"],
    sampleGreeting: "Hola, benvingut a WeLingo.",
  }),

  // Middle East
  defineLang({
    code: "tr",
    isoCode: "tr",
    locale: "tr-TR",
    nativeName: "Türkçe",
    englishName: "Turkish",
    region: "middle_east",
    rtl: false,
    priorityFallback: true,
    aliases: ["turkish", "turkce", "turkey", "turkiye"],
    sampleGreeting: "Merhaba, WeLingo'ya hoş geldiniz.",
  }),
  defineLang({
    code: "he",
    isoCode: "he",
    locale: "he-IL",
    nativeName: "עברית",
    englishName: "Hebrew",
    region: "middle_east",
    rtl: true,
    aliases: ["hebrew", "ivrit", "israel"],
    sampleGreeting: "שלום, ברוכים הבאים ל-WeLingo.",
  }),
  defineLang({
    code: "fa",
    isoCode: "fa",
    locale: "fa-IR",
    nativeName: "فارسی",
    englishName: "Persian (Farsi)",
    region: "middle_east",
    rtl: true,
    aliases: ["persian", "farsi", "iran"],
    sampleGreeting: "سلام، به WeLingo خوش آمدید.",
  }),

  // Asia
  defineLang({
    code: "ur",
    isoCode: "ur",
    locale: "ur-PK",
    nativeName: "اردو",
    englishName: "Urdu",
    region: "asia",
    rtl: true,
    aliases: ["urdu", "pakistan"],
    sampleGreeting: "سلام، WeLingo میں خوش آمدید۔",
  }),
  defineLang({
    code: "bn",
    isoCode: "bn",
    locale: "bn-BD",
    nativeName: "বাংলা",
    englishName: "Bengali",
    region: "asia",
    rtl: false,
    aliases: ["bengali", "bangla", "bangladesh", "india"],
    sampleGreeting: "নমস্কার, WeLingo-এ স্বাগতম।",
  }),
  defineLang({
    code: "ta",
    isoCode: "ta",
    locale: "ta-IN",
    nativeName: "தமிழ்",
    englishName: "Tamil",
    region: "asia",
    rtl: false,
    aliases: ["tamil", "india", "sri lanka", "singapore"],
    sampleGreeting: "வணக்கம், WeLingo-க்கு வரவேற்கிறோம்.",
  }),
  defineLang({
    code: "te",
    isoCode: "te",
    locale: "te-IN",
    nativeName: "తెలుగు",
    englishName: "Telugu",
    region: "asia",
    rtl: false,
    aliases: ["telugu", "india"],
    sampleGreeting: "నమస్కారం, WeLingo కు స్వాగతం.",
  }),
  defineLang({
    code: "mr",
    isoCode: "mr",
    locale: "mr-IN",
    nativeName: "मराठी",
    englishName: "Marathi",
    region: "asia",
    rtl: false,
    aliases: ["marathi", "india"],
    sampleGreeting: "नमस्कार, WeLingo मध्ये आपले स्वागत आहे.",
  }),
  defineLang({
    code: "th",
    isoCode: "th",
    locale: "th-TH",
    nativeName: "ไทย",
    englishName: "Thai",
    region: "asia",
    rtl: false,
    priorityFallback: true,
    aliases: ["thai", "thailand"],
    sampleGreeting: "สวัสดี ยินดีต้อนรับสู่ WeLingo",
  }),
  defineLang({
    code: "tl",
    isoCode: "tl",
    locale: "fil-PH",
    nativeName: "Filipino",
    englishName: "Filipino (Tagalog)",
    region: "asia",
    rtl: false,
    aliases: ["filipino", "tagalog", "philippines"],
    sampleGreeting: "Kumusta, maligayang pagdating sa WeLingo.",
  }),
  defineLang({
    code: "ms",
    isoCode: "ms",
    locale: "ms-MY",
    nativeName: "Bahasa Melayu",
    englishName: "Malay",
    region: "asia",
    rtl: false,
    aliases: ["malay", "melayu", "malaysia", "singapore"],
    sampleGreeting: "Helo, selamat datang ke WeLingo.",
  }),
  defineLang({
    code: "my",
    isoCode: "my",
    locale: "my-MM",
    nativeName: "မြန်မာဘာသာ",
    englishName: "Burmese",
    region: "asia",
    rtl: false,
    aliases: ["burmese", "myanmar"],
    sampleGreeting: "မင်္ဂလာပါ WeLingo မှ ကြိုဆိုပါတယ်။",
  }),
  defineLang({
    code: "km",
    isoCode: "km",
    locale: "km-KH",
    nativeName: "ភាសាខ្មែរ",
    englishName: "Khmer",
    region: "asia",
    rtl: false,
    aliases: ["khmer", "cambodian", "cambodia"],
    sampleGreeting: "សួស្តី សូមស្វាគមន៍មកកាន់ WeLingo។",
  }),

  // Americas
  defineLang({
    code: "ht",
    isoCode: "ht",
    locale: "ht-HT",
    nativeName: "Kreyòl Ayisyen",
    englishName: "Haitian Creole",
    region: "americas",
    rtl: false,
    aliases: ["haitian", "creole", "kreyol", "haiti"],
    sampleGreeting: "Bonjou, byenvini sou WeLingo.",
  }),

  // Oceania
  defineLang({
    code: "mi",
    isoCode: "mi",
    locale: "mi-NZ",
    nativeName: "Te Reo Māori",
    englishName: "Māori",
    region: "oceania",
    rtl: false,
    aliases: ["maori", "new zealand", "aotearoa"],
    sampleGreeting: "Kia ora, nau mai ki WeLingo.",
  }),
  defineLang({
    code: "sm",
    isoCode: "sm",
    locale: "sm-WS",
    nativeName: "Gagana Sāmoa",
    englishName: "Samoan",
    region: "oceania",
    rtl: false,
    aliases: ["samoan", "samoa", "pacific"],
    sampleGreeting: "Talofa, afio mai i WeLingo.",
  }),
] as const;

export type LanguageCode = string;

export const LANGUAGE_LIST: readonly LanguageInfo[] = GLOBAL_LANGUAGES;

export const LANGUAGES_BY_CODE: Record<string, LanguageInfo> = Object.fromEntries(
  GLOBAL_LANGUAGES.map((lang) => [lang.code, lang])
);

export const LANGUAGE_CODES: readonly string[] = GLOBAL_LANGUAGES.map(
  (l) => l.code
);

export const REGION_LABELS: Record<LanguageRegion, string> = {
  africa: "Africa",
  europe: "Europe",
  asia: "Asia",
  middle_east: "Middle East",
  americas: "Americas",
  oceania: "Oceania",
};

/** Backward-compatible alias for UI code referencing planned expansion languages. */
export const PLANNED_LANGUAGES: readonly LanguageInfo[] = GLOBAL_LANGUAGES.filter(
  (l) => !l.verifiedOutputByDefault
);

export function normalizeLanguageCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed in LANGUAGES_BY_CODE) return trimmed;
  // Normalize BCP-47 regional locales (e.g. `sw-TZ` -> `sw`, `zh-CN` -> `zh`)
  const base = trimmed.split(/[-_]/)[0] ?? "";
  if (base in LANGUAGES_BY_CODE) return base;
  return null;
}

export function isLanguageCode(value: unknown): value is LanguageCode {
  return normalizeLanguageCode(value) !== null;
}

export function getLanguage(code: string | null | undefined): LanguageInfo {
  const norm = normalizeLanguageCode(code);
  return norm ? LANGUAGES_BY_CODE[norm]! : LANGUAGES_BY_CODE.en!;
}

export function isRtlLanguage(code: string | null | undefined): boolean {
  return getLanguage(code).rtl;
}

/**
 * Returns the languages whose audio output is currently verified/enabled for
 * live translation based on active backend capabilities (dedicated 13 targets
 * + any admin-validated fallback languages when fallback models are enabled).
 */
export function getAvailableOutputLanguages(options?: {
  enabledLanguages?: readonly string[];
  fallbackEnabled?: boolean;
  validatedFallbackLanguages?: readonly string[];
}): readonly LanguageInfo[] {
  const enabledSet = options?.enabledLanguages
    ? new Set(options.enabledLanguages)
    : null;
  const fallbackOn = Boolean(options?.fallbackEnabled);
  const validatedFallback = new Set(options?.validatedFallbackLanguages ?? []);

  return GLOBAL_LANGUAGES.filter((lang) => {
    if (enabledSet && !enabledSet.has(lang.code)) return false;
    if (lang.verifiedOutputByDefault) return true;
    return fallbackOn && validatedFallback.has(lang.code);
  });
}

export function searchLanguages(
  query: string,
  list: readonly LanguageInfo[] = GLOBAL_LANGUAGES,
  region: LanguageRegion | "all" = "all"
): LanguageInfo[] {
  const q = query.trim().toLowerCase();
  return list.filter((lang) => {
    if (region !== "all" && lang.region !== region) return false;
    if (!q) return true;
    return (
      lang.nativeName.toLowerCase().includes(q) ||
      lang.englishName.toLowerCase().includes(q) ||
      lang.code.toLowerCase().includes(q) ||
      lang.locale.toLowerCase().includes(q) ||
      lang.aliases.some((a) => a.toLowerCase().includes(q))
    );
  });
}

export const VOICE_PROFILES: readonly {
  id: VoiceStyle;
  label: string;
  description: string;
  openaiVoice: string;
}[] = [
  {
    id: "natural",
    label: "Natural",
    description: "Balanced voice with consistent character per speaker.",
    openaiVoice: "marin",
  },
  {
    id: "warm",
    label: "Warm",
    description: "Gentle conversational tone for everyday talks.",
    openaiVoice: "cedar",
  },
  {
    id: "clear",
    label: "Clear",
    description: "Crisp pronunciation for busy streets and groups.",
    openaiVoice: "alloy",
  },
] as const;

/** Official OpenAI Realtime API output voices for fallback interpreter sessions. */
export const OPENAI_REALTIME_VOICES = [
  "marin",
  "cedar",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
] as const;

export type OpenAIRealtimeVoice = (typeof OPENAI_REALTIME_VOICES)[number];

export function resolveOpenAIVoice(
  style: VoiceStyle = "natural",
  speakerSeed?: string
): OpenAIRealtimeVoice {
  if (style === "warm") return "cedar";
  if (style === "clear") return "alloy";
  if (speakerSeed) {
    // Deterministic per-speaker voice consistency across group calls
    let hash = 0;
    for (let i = 0; i < speakerSeed.length; i++) {
      hash = (hash * 31 + speakerSeed.charCodeAt(i)) >>> 0;
    }
    const preferredPool: readonly OpenAIRealtimeVoice[] = [
      "marin",
      "cedar",
      "coral",
      "sage",
      "verse",
      "ash",
    ];
    return preferredPool[hash % preferredPool.length]!;
  }
  return "marin";
}
