const DUBBED = [
  ["dubbed_he", /מדובב ל?עברית/],
  ["dubbed_ru", /מדובב ל?רוסית/],
];

/** Dubbing tags from a chain's Hebrew note; a bare "מדובב" does not say the language. */
export function dubbing(text = "") {
  if (!text.includes("מדובב")) return [];
  return ["dubbed", ...DUBBED.filter(([, re]) => re.test(text)).map(([tag]) => tag)];
}
