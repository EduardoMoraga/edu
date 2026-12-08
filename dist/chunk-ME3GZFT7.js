// src/brain/clean-text.ts
var TITLE_CONTROLS = /[ \t]*[\u0000-\u001f\u007f-\u009f\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]+[ \t]*/g;
var cleanTitle = (title) => title.replace(TITLE_CONTROLS, " ").trim();
var cleanBody = (body) => body.replace(/\u0000/g, "");

export {
  cleanTitle,
  cleanBody
};
//# sourceMappingURL=chunk-ME3GZFT7.js.map