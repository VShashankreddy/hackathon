/**
 * Languages for the side panel. The live list comes from GET /api/health
 * ("languages"); this copy is only used if the backend does not send one.
 * Every language Sarvam STT can detect is supported end to end.
 *
 * The non-English phrases below need a native-speaker check before the demo.
 */
(function (global) {
  const LANGUAGES = [
    { code: "te-IN", name: "Telugu" },
    { code: "hi-IN", name: "Hindi" },
    { code: "en-IN", name: "English" },
    { code: "ta-IN", name: "Tamil" },
    { code: "kn-IN", name: "Kannada" },
    { code: "ml-IN", name: "Malayalam" },
    { code: "mr-IN", name: "Marathi" },
    { code: "bn-IN", name: "Bengali" },
    { code: "gu-IN", name: "Gujarati" },
    { code: "pa-IN", name: "Punjabi" },
    { code: "od-IN", name: "Odia" },
  ];

  /** Spoken when Sarvam STT fails (we only know the previous turn's language). */
  const STT_FAILED = {
    "en-IN": "Sorry, the speech service did not work. Please try again, or type instead.",
    "hi-IN": "माफ़ कीजिए, आवाज़ समझने की सेवा नहीं चली। फिर से बोलिए या टाइप कीजिए।",
    "te-IN": "క్షమించండి, మాట గుర్తింపు పని చేయలేదు. మళ్ళీ చెప్పండి లేదా టైప్ చేయండి.",
    "ta-IN": "மன்னிக்கவும், பேச்சு சேவை வேலை செய்யவில்லை. மீண்டும் சொல்லுங்கள் அல்லது டைப் செய்யுங்கள்.",
    "kn-IN": "ಕ್ಷಮಿಸಿ, ಧ್ವನಿ ಸೇವೆ ಕೆಲಸ ಮಾಡಲಿಲ್ಲ. ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.",
    "ml-IN": "ക്ഷമിക്കണം, സംഭാഷണ സേവനം പ്രവർത്തിച്ചില്ല. വീണ്ടും പറയൂ അല്ലെങ്കിൽ ടൈപ്പ് ചെയ്യൂ.",
    "mr-IN": "माफ करा, आवाज ओळखण्याची सेवा चालली नाही. पुन्हा बोला किंवा टाइप करा.",
    "bn-IN": "দুঃখিত, কথা বোঝার পরিষেবা কাজ করেনি। আবার বলুন বা টাইপ করুন।",
    "gu-IN": "માફ કરશો, અવાજ ઓળખવાની સેવા ચાલી નહીં. ફરી બોલો અથવા ટાઇપ કરો.",
    "pa-IN": "ਮਾਫ਼ ਕਰਨਾ, ਆਵਾਜ਼ ਸਮਝਣ ਵਾਲੀ ਸੇਵਾ ਨਹੀਂ ਚੱਲੀ। ਦੁਬਾਰਾ ਬੋਲੋ ਜਾਂ ਟਾਈਪ ਕਰੋ।",
    "od-IN": "କ୍ଷମା କରନ୍ତୁ, କଥା ବୁଝିବା ସେବା କାମ କଲା ନାହିଁ। ପୁଣି କୁହନ୍ତୁ କିମ୍ବା ଟାଇପ୍ କରନ୍ତୁ।",
  };

  /** No speech in the recording (empty, too short, or Sarvam heard nothing) — not a service failure. */
  const NOT_HEARD = {
    "en-IN": "I didn't catch that. Hold the button and speak.",
    "hi-IN": "मैं सुन नहीं पाया। बटन दबाकर रखिए और बोलिए।",
    "te-IN": "నాకు వినిపించలేదు. బటన్ నొక్కి పట్టుకుని మాట్లాడండి.",
    "ta-IN": "எனக்குக் கேட்கவில்லை. பட்டனை அழுத்திப் பிடித்துப் பேசுங்கள்.",
    "kn-IN": "ನನಗೆ ಕೇಳಿಸಲಿಲ್ಲ. ಬಟನ್ ಒತ್ತಿ ಹಿಡಿದು ಮಾತನಾಡಿ.",
    "ml-IN": "എനിക്ക് കേട്ടില്ല. ബട്ടൺ അമർത്തിപ്പിടിച്ച് സംസാരിക്കൂ.",
    "mr-IN": "मला ऐकू आले नाही. बटण दाबून ठेवा आणि बोला.",
    "bn-IN": "আমি শুনতে পাইনি। বোতাম চেপে ধরে কথা বলুন।",
    "gu-IN": "મને સંભળાયું નહીં. બટન દબાવી રાખો અને બોલો.",
    "pa-IN": "ਮੈਨੂੰ ਸੁਣਾਈ ਨਹੀਂ ਦਿੱਤਾ। ਬਟਨ ਦਬਾ ਕੇ ਰੱਖੋ ਅਤੇ ਬੋਲੋ।",
    "od-IN": "ମୁଁ ଶୁଣିପାରିଲି ନାହିଁ। ବଟନ୍ ଦବାଇ ଧରି କୁହନ୍ତୁ।",
  };

  /** Spoken only if /api/readback itself fails after a partly failed fill. */
  const FILL_FAILED = {
    "en-IN": "Some fields could not be filled. Please check the fields marked in red.",
    "hi-IN": "कुछ फ़ील्ड नहीं भर पाए। कृपया लाल निशान वाले फ़ील्ड जाँच लीजिए।",
    "te-IN": "కొన్ని ఫీల్డ్‌లు నింపలేకపోయాను. దయచేసి ఎరుపు గుర్తు ఉన్న ఫీల్డ్‌లు చూడండి.",
    "ta-IN": "சில புலங்களை நிரப்ப முடியவில்லை. சிவப்பு குறியிட்ட புலங்களைச் சரிபார்க்கவும்.",
    "kn-IN": "ಕೆಲವು ಫೀಲ್ಡ್‌ಗಳನ್ನು ತುಂಬಲು ಆಗಲಿಲ್ಲ. ಕೆಂಪು ಗುರುತಿನ ಫೀಲ್ಡ್‌ಗಳನ್ನು ನೋಡಿ.",
    "ml-IN": "ചില ഫീൽഡുകൾ പൂരിപ്പിക്കാൻ കഴിഞ്ഞില്ല. ചുവപ്പ് അടയാളമുള്ള ഫീൽഡുകൾ പരിശോധിക്കൂ.",
    "mr-IN": "काही फील्ड भरता आले नाहीत. लाल खूण असलेली फील्ड तपासा.",
    "bn-IN": "কিছু ঘর পূরণ করা যায়নি। লাল চিহ্নিত ঘরগুলো দেখে নিন।",
    "gu-IN": "કેટલાક ફીલ્ડ ભરી શકાયા નહીં. લાલ નિશાનવાળા ફીલ્ડ તપાસો.",
    "pa-IN": "ਕੁਝ ਖਾਨੇ ਭਰੇ ਨਹੀਂ ਜਾ ਸਕੇ। ਲਾਲ ਨਿਸ਼ਾਨ ਵਾਲੇ ਖਾਨੇ ਵੇਖੋ।",
    "od-IN": "କିଛି ଫିଲ୍ଡ ଭରିହେଲା ନାହିଁ। ଲାଲ ଚିହ୍ନିତ ଫିଲ୍ଡ ଦେଖନ୍ତୁ।",
  };

  /** Debug samples (CPGRAMS replica), from frontend/src/languages.ts. */
  const SAMPLES = [
    {
      label: "Telugu — full form",
      text: "నా పేరు రమేష్ కుమార్, జెండర్ మేల్, అడ్రస్ 12-4-88 కాజీపేట, స్టేట్ తెలంగాణ, డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ, పిన్ కోడ్ 506001, మొబైల్ నంబర్ 9848012345, ఈమెయిల్ ramesh.kumar@example.com.",
    },
    {
      label: "Hinglish — full form",
      text: "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com.",
    },
    { label: "Tamil — name", text: "என் பெயர் ரமேஷ் குமார், மொபைல் 9848012345" },
    { label: "Correction — district", text: "District Warangal nahi, Hanamkonda" },
    { label: "Confirm", text: "haan sahi hai" },
    { label: "Review", text: "review" },
    { label: "Question (te)", text: "ఈ ఫిర్యాదు చేయడానికి ఫీజు ఎంత?" },
  ];

  /** Chrome speech / voices use "or-IN" for Odia; Sarvam uses "od-IN". */
  function browserCode(code) {
    return code === "od-IN" ? "or-IN" : code;
  }

  function nameOf(code, list) {
    const hit = (list || LANGUAGES).find((l) => l.code === code);
    return hit ? hit.name : code;
  }

  function phrase(table, code) {
    return table[code] || table["en-IN"];
  }

  global.TalkFillLanguages = { LANGUAGES, STT_FAILED, NOT_HEARD, FILL_FAILED, SAMPLES, browserCode, nameOf, phrase };
})(typeof self !== "undefined" ? self : window);
