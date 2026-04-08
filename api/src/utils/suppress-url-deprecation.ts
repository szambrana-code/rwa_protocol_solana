/**
 * Debe importarse antes que express, pg, morgan, etc.
 * Silencia DEP0169 (url.parse deprecado) emitido por dependencias transitivas.
 */
process.on("warning", (warning) => {
  if (warning.name === "DeprecationWarning" && warning.message.includes("DEP0169")) {
    return;
  }
  console.warn(warning.name, warning.message);
});
