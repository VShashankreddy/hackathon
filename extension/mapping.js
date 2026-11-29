/**
 * Map TalkFill logical field ids ↔ live pgportal.gov.in/Registration DOM.
 * Inspected 29 Nov 2026: Select2 on Country/State/District; Sex radios M/F/O.
 */
(function (global) {
  const GENDER_TO_LIVE = {
    male: "M",
    female: "F",
    transgender: "O",
    m: "M",
    f: "F",
    o: "O",
  };
  const GENDER_FROM_LIVE = { M: "Male", F: "Female", O: "Transgender" };

  /** Logical TalkFill id → live DOM name attribute */
  const LIVE_NAME = {
    name: "Name",
    gender: "Sex",
    address: "Address1",
    country: "Country",
    state: "State",
    district: "District",
    pincode: "Pincode",
    mobile: "MobileNo",
    phone: "PhoneNo",
    email: "EmailAddress",
    captcha: "Captcha",
  };

  const FILL_ORDER = [
    "name",
    "gender",
    "address",
    "country",
    "state",
    "district",
    "pincode",
    "mobile",
    "phone",
    "email",
  ];

  const FORBIDDEN = new Set(["captcha"]);

  /** District spellings on the live portal that differ from our replica. */
  const DISTRICT_ALIASES = {
    hanamkonda: "Hanumakonda",
    hanmakonda: "Hanumakonda",
    "hanam konda": "Hanumakonda",
  };

  function toLiveGender(value) {
    if (!value) return value;
    return GENDER_TO_LIVE[String(value).trim().toLowerCase()] || value;
  }

  function fromLiveGender(value) {
    return GENDER_FROM_LIVE[value] || value;
  }

  function normalizeDistrict(value) {
    const key = String(value || "")
      .trim()
      .toLowerCase();
    return DISTRICT_ALIASES[key] || value;
  }

  function toLiveAction(action) {
    const field = action.field;
    if (FORBIDDEN.has(field)) return null;
    const live = LIVE_NAME[field];
    if (!live) return null;
    let value = action.value;
    if (field === "gender") value = toLiveGender(value);
    if (field === "district") value = normalizeDistrict(value);
    return { field: live, logical: field, op: action.op, value };
  }

  global.TalkFillMapping = {
    LIVE_NAME,
    FILL_ORDER,
    FORBIDDEN,
    toLiveAction,
    toLiveGender,
    fromLiveGender,
    normalizeDistrict,
  };
})(typeof self !== "undefined" ? self : window);
