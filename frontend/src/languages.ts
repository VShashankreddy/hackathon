export type LangCode = "te-IN" | "hi-IN" | "en-IN";

export const LANGUAGES: { code: LangCode; label: string; native: string }[] = [
  { code: "te-IN", label: "Telugu", native: "తెలుగు" },
  { code: "hi-IN", label: "Hindi", native: "हिन्दी" },
  { code: "en-IN", label: "English", native: "English" },
];

export const INTRO: Record<LangCode, string> = {
  "te-IN":
    "ఇది CPGRAMS రిజిస్ట్రేషన్ ఫారం. బటన్ నొక్కి పట్టుకుని మీ పేరు, జెండర్, అడ్రస్, స్టేట్, డిస్ట్రిక్ట్, పిన్ కోడ్, మొబైల్, ఈమెయిల్ చెప్పండి.",
  "hi-IN":
    "यह CPGRAMS रजिस्ट्रेशन फ़ॉर्म है। बटन दबाकर रखें और अपना नाम, जेंडर, पता, स्टेट, डिस्ट्रिक्ट, पिनकोड, मोबाइल और ईमेल बताइए।",
  "en-IN":
    "This is the CPGRAMS registration form. Hold the button and tell me your name, gender, address, state, district, pincode, mobile and email.",
};
