---
{"title": "Un ensayo general antes de poner el sitio en línea", "slug": "un-ensayo-general-antes-de-poner-el-sitio-en-linea", "excerpt": "La puesta en línea de un sitio se puede ensayar en un servidor que después se desecha. Nuestro ensayo antes de la versión 3.9 sacó a la luz fallos que, de otro modo, solo habrían aparecido con el sitio ya en marcha.", "imageAlt": "Un ordenador pequeño, gris y sencillo, solo sobre una mesa blanca. Tiene conectado un único cable de red naranja y detrás se ven, desenfocados, grandes armarios de servidores."}
---
Cuando un sitio web se pone en línea por primera vez, lo que falla suele estar donde nadie había pensado mirar. Por eso, antes de que saliera la versión 3.9, recorrimos todo el camino allí donde un fallo no cuesta nada: en un servidor que después se desecha.

## Un servidor de usar y tirar

El servidor de prueba es una máquina virtual: un ordenador que solo existe como programa en un equipo con Linux y que puede volver a un estado guardado. En él pone su sitio en línea igual que en un servidor alquilado y después provoca a propósito lo que tarde o temprano le ocurre a un sitio, desde una actualización defectuosa hasta la pérdida del servidor entero. Los pasos están en la guía `docs/setup/trial-server.md`, en inglés, que se incluye con basic.

## Lo que encontró nuestro ensayo

Teníamos una copia de seguridad y no pudimos restaurarla. Docker, el programa que hace funcionar el sitio en el servidor, escribe ahora en minúsculas un mensaje que basic esperaba con mayúscula inicial. La restauración habría fallado igual en cualquier servidor con esa versión de Docker. La versión 3.9 admite las dos formas.

Cuando enviamos una solicitud de contacto de prueba, la notificación fue a parar a una dirección inventada, tomada de los datos iniciales que trae todo sitio nuevo. Un proveedor de correo real habría rechazado el mensaje y nadie se habría enterado de la solicitud. Por eso, introducir sus propias direcciones es ahora un paso aparte en las guías, antes de que llegue el primer visitante.

## Cuánto se tarda

Con el servidor ya preparado, la primera puesta en línea del sitio llevó 3 minutos y 40 segundos, y una actualización corriente, alrededor de minuto y medio. Cuando se perdió el servidor, pasaron algo menos de diez minutos desde un servidor de repuesto vacío hasta la primera página del sitio anterior, con los comandos preparados de antemano.
