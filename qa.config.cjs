// Configuració de la QA en un iPhone emulat. Només contra `npm run dev` amb dades de scripts/demo-seed.mjs.
module.exports = {
  base: "http://127.0.0.1:8787",
  idioma: "ca-ES",
  listo: ".screen",
  cargando: ".skeleton, .spinner",
  rutas: [
    { nombre: "inici", ruta: "/" },
    { nombre: "revisar", ruta: "/revisar" },
    { nombre: "analitzar", ruta: "/analitzar" },
    { nombre: "deutes", ruta: "/deutes" },
    { nombre: "ajustos", ruta: "/ajustos" },
  ],
  hoja: { ruta: "/", abrir: ".tabadd", panel: ".sheet", asa: ".sheet header" },
  gestos: [
    { desde: "/", hacia: "izquierda", llega: "/revisar" },
    { desde: "/analitzar", hacia: "izquierda", llega: "/deutes" },
  ],
  offline: ".offline",
};
