# Buses de Gijón en directo

Mapa en tiempo real de los autobuses de Gijón: por dónde van, qué recorrido hacen y cuánto falta para que lleguen a tu parada.

**[bus-xixon.davillafer.dev](https://bus-xixon.davillafer.dev)** (se entra con una cuenta de EMTUSA, la misma de la app oficial)

![Todos los buses en circulación](docs/inicio.png)

> Proyecto personal, no oficial y ajeno a EMTUSA. Usa la misma API que su app, que no está documentada para terceros ni autorizada para este uso: puede cambiar o dejar de funcionar en cualquier momento.

## Qué hace

- **Buses que se mueven de verdad.** EMTUSA da posiciones cada 30 segundos; entre dato y dato, cada bus avanza por su recorrido con una predicción y corrige la velocidad cuando llega el dato real, sin saltos.
- **Recorridos por sentido**, con dos tonos, flechas y las paradas de cada línea. Se pueden comparar varias líneas.
- **Paradas:** próximas llegadas, buses que vienen destacados en el mapa y favoritas con su propio pin.
- **Buscador** de líneas y paradas.
- **Pensado para el móvil**, con un panel que se desliza sobre el mapa.

| Una línea | Una parada |
|---|---|
| ![Recorrido de la línea 1 en sus dos sentidos](docs/linea.png) | ![Próximas llegadas a una parada y trayecto de la línea 4](docs/parada.png) |

![En el móvil: inicio, línea, parada y búsqueda](docs/movil.png)

## Privacidad

No hay servidor propio ni analítica: es una web estática y el navegador habla directamente con EMTUSA.

- La contraseña se envía solo a EMTUSA, al entrar, y no se guarda.
- En el navegador quedan el permiso temporal que devuelve EMTUSA, las paradas favoritas y una copia de líneas y paradas. Sin «Recordarme», el permiso se borra al cerrar la pestaña.
- El mapa de fondo se pide a OpenFreeMap. Si falta el trazado de un recorrido, se piden a OSRM las calles entre sus paradas; no recibe ningún dato de la cuenta.

## Ejecutarlo

Requiere Node 22.

```sh
npm install
npm start   # http://localhost:4321
npm test
```

No necesita claves ni variables de entorno. Para publicarlo, `npm run build` deja la web en `dist/`; `vercel.json` ya incluye las cabeceras de seguridad. En otro alojamiento hay que configurarlas a mano (están en `src/files.js`).

## Cómo está hecho

JavaScript sin framework ni compilación, con [Leaflet](https://leafletjs.com) y [MapLibre](https://maplibre.org).

| Archivo | Contenido |
|---|---|
| `public/data/` | Sesión, consultas a EMTUSA y caché del navegador |
| `public/app.js` | Buses, recorridos y panel |
| `public/stops.js` | Paradas, llegadas y favoritas |
| `public/sheet.js` | Panel deslizable y encuadre del mapa |
| `public/geometry.js` | Cálculos: predicción, movimiento, flechas y tonos |
| `public/basemap.js` | Estilo del mapa de fondo |
| `recorridos/` | Trazados por calles ya calculados |

**La predicción.** La velocidad prevista mezcla la última observada (35 %) con la habitual, 4 m/s (65 %). En 343 casos reales, el error medio al llegar el dato siguiente fue de 77 m, frente a 111 m sin predecir.

**Los recorridos.** EMTUSA solo da las paradas. El trazado entre ellas es una estimación de OSRM para coches, así que puede no coincidir en carriles bus.

**`api:api`**, en `public/data/emtusa.js`, es el identificador genérico que exige la API para iniciar sesión. No es una cuenta ni da acceso a datos por sí solo.

## Licencia y datos

El código tiene licencia [MIT](LICENSE). Los datos no:

- Posiciones, líneas, horarios y paradas: EMTUSA.
- Mapa y trazados de `recorridos/`: © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright), licencia ODbL, a través de [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org) y [OSRM](https://project-osrm.org).
