// Sólo harness Node: Next/Vercel procesa el CSS real; estas pruebas comprueban contrato/markup, no estilo visual.
require.extensions['.css'] = function (module) { module.exports = {}; };
