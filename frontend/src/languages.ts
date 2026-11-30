export type LangCode = "te-IN" | "hi-IN" | "en-IN";
/** "auto" = Sarvam detects the language every turn (Sarvam mode only). */
export type LangChoice = LangCode | "auto";

export const LANGUAGES: { code: LangCode; label: string; native: string }[] = [
  { code: "te-IN", label: "Telugu", native: "తెలుగు" },
  { code: "hi-IN", label: "Hindi", native: "हिन्दी" },
  { code: "en-IN", label: "English", native: "English" },
];

export const AUTO_INTRO =
  "Speak in any Indian language — TalkFill detects it and replies in the same language. Fill the form or ask about this page.";

export const INTRO: Record<LangCode, string> = {
  "te-IN":
    "ఇది CPGRAMS రిజిస్ట్రేషన్ ఫారం. బటన్ నొక్కి పట్టుకుని మీ పేరు, జెండర్, అడ్రస్, స్టేట్, డిస్ట్రిక్ట్, పిన్ కోడ్, మొబైల్, ఈమెయిల్ చెప్పండి.",
  "hi-IN":
    "यह CPGRAMS रजिस्ट्रेशन फ़ॉर्म है। बटन दबाकर रखें और अपना नाम, जेंडर, पता, स्टेट, डिस्ट्रिक्ट, पिनकोड, मोबाइल और ईमेल बताइए।",
  "en-IN":
    "This is the CPGRAMS registration form. Hold the button and tell me your name, gender, address, state, district, pincode, mobile and email.",
};

export const SAMPLES: { label: string; lang: LangCode; text: string }[] = [
  {
    label: "Telugu — full form",
    lang: "te-IN",
    text: "నా పేరు రమేష్ కుమార్, జెండర్ మేల్, అడ్రస్ 12-4-88 కాజీపేట, స్టేట్ తెలంగాణ, డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ, పిన్ కోడ్ 506001, మొబైల్ నంబర్ 9848012345, ఈమెయిల్ ramesh.kumar@example.com.",
  },
  {
    label: "Hinglish — full form",
    lang: "hi-IN",
    text: "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com.",
  },
  { label: "Correction — district", lang: "hi-IN", text: "District Warangal nahi, Hanamkonda" },
  { label: "Correction — pincode (te)", lang: "te-IN", text: "పిన్ కోడ్ తప్పు, 506002" },
  { label: "Review", lang: "en-IN", text: "review" },
  { label: "Question (te)", lang: "te-IN", text: "ఈ ఫిర్యాదు చేయడానికి ఫీజు ఎంత?" },
  { label: "Question (hi)", lang: "hi-IN", text: "RTI wali shikayat yahan kar sakte hain kya?" },
];
