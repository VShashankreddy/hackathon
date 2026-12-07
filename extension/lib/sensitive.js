/**
 * Fields TalkFill never reads or fills: captcha, password, OTP, PIN, Aadhaar.
 * Mirror of backend/app/sensitive.py — the pattern between the markers must stay
 * identical (backend test_sensitive.py checks it).
 * Loaded into the form tab (content script) and the side panel.
 */
(function (global) {
  // SENSITIVE_PATTERN_START
  const PATTERN =
    "captcha|security code|verification code|password|passcode|\\botp|one time password" +
    "|\\bm ?pin\\b|\\bupi pin\\b|\\batm pin\\b|\\bpin\\b(?! ?code)|aadhaar|aadhar|\\buid\\b";
  // SENSITIVE_PATTERN_END
  const RE = new RegExp(PATTERN);

  /** "mobileOtp" → "mobile otp", "OTPVerify" → "otp verify", "otp_code" → "otp code". */
  function normalize(text) {
    return String(text || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/[_\-./:]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function matches(...parts) {
    return parts.some((p) => p && RE.test(normalize(p)));
  }

  /** Whole-control check: type / autocomplete as well as name, id and label. */
  function isSensitiveControl(el, label) {
    if (!el || el.nodeType !== 1) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (ac.includes("password") || ac.includes("one-time-code")) return true;
    return matches(el.getAttribute("name"), el.id, label, el.getAttribute("aria-label"));
  }

  global.TalkFillSensitive = { PATTERN, normalize, matches, isSensitiveControl };
})(typeof self !== "undefined" ? self : window);
