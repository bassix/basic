# Ajustes

En la barra lateral, abra **Ajustes** para configurar el sitio en su conjunto. Aquí se definen el nombre, los idiomas, los datos del propietario del sitio web, los colores, la tipografía, los textos legales, el aviso de cookies y la protección de los formularios contra el spam. También encontrará enlaces a los ajustes propios de cada módulo.

Las tareas de este capítulo corresponden a la administración, con una excepción: [Editar y publicar un texto legal](#editar-y-publicar-un-texto-legal) también está al alcance del perfil Redacción. Con ese perfil, **Aviso legal y privacidad** muestra solo los textos legales. Las condiciones, el aviso de plantilla y el aviso de cookies de esa página siguen en manos de la administración. Si solo tiene permiso de lectura, verá «Puede ver esta configuración, pero no cambiarla».

## Tareas

### Localizar un ajuste

1. Abra **Ajustes › Todos los ajustes**.
2. En **Plataforma**, elija **Sitio web**, **Diseño**, **Aviso legal y privacidad**, **Protección de formularios** o **Seguridad**. Cada tarjeta resume el estado actual del área.
3. Para configurar un módulo, busque su fila en la tabla **Ajustes de los módulos**, bajo las tarjetas, y pulse **Abrir**.

También puede pulsar Ctrl K (⌘K en Mac) y escribir el nombre de un campo en el buscador para ir directamente a él.

### Guardar un apartado

Las páginas de ajustes se dividen en apartados. Cada uno tiene sus propios botones **Guardar** y **Descartar** y un contador de cambios pendientes. Puede guardar un apartado sin afectar a los demás.

### Cambiar el nombre y los idiomas del sitio

1. Abra **Ajustes › Sitio web**.
2. En **Sitio**, modifique **Nombre del sitio**.
3. Elija el **Idioma predeterminado**.
4. En **Idiomas activos**, marque los que necesite para editar contenidos y comunicarse. El idioma predeterminado siempre permanece activo. Para desactivarlo, elija primero otro como predeterminado.
5. Pulse **Guardar** en ese apartado.

Los idiomas del sitio público se definen al crear el sitio. Marcar un idioma aquí no añade ninguno. Véase [Idiomas activos](website-languages.md).

El logotipo se configura al crear el sitio y no se puede cambiar aquí.

### Elegir una imagen para compartir páginas

Esta imagen aparecerá cuando alguien comparta una página que no tenga imagen propia.

1. Abra **Ajustes › Sitio web**.
2. En **Imagen predeterminada para compartir**, pulse **Seleccionar imagen para compartir** y elija una de la biblioteca de medios.
3. Pulse **Guardar**.

La imagen debe estar publicada y medir al menos 1200 × 630 píxeles. Si el área de administración la rechaza, pida al servicio técnico que la prepare para compartirla. Para dejar la selección vacía, pulse **Quitar imagen para compartir**.

### Introducir los datos del propietario del sitio web

Estos datos se utilizan en el pie de página y en el aviso legal. Aquí se indican también los destinatarios internos del correo.

1. Abra **Ajustes › Sitio web** y baje hasta **Propietario del sitio web**.
2. Use los enlaces de **Secciones** para desplazarse entre **Empresa**, **Personas y funciones**, **Dirección**, **Contactos públicos**, **Destinatarios internos**, **Envío de correo**, **Datos legales** y **Desarrollo del sitio web y agencia**.
3. Rellene los campos. Para incluir más personas, pulse **Añadir representante**. Para incluir más direcciones de correo, pulse **Añadir dirección**. Con **Igual que el propietario** puede copiar los datos del propietario para una función concreta.
4. Consulte **Vista previa** para comprobar cómo quedarán el pie y el aviso legal con los datos que aún no ha guardado.
5. Pulse **Guardar**.

Los campos de **Destinatarios internos** y **Envío de correo** llevan la indicación «Interno: nunca se muestra en el sitio web». Los destinatarios indicados reciben las solicitudes de contacto y los avisos del sistema y de moderación.

Deje en blanco las direcciones de remitente, devoluciones y respuesta para usar la configuración del servidor. Si el servidor no tiene una dirección de devoluciones o de respuesta, el sitio usa la del remitente para ese campo.

### Elegir los colores y la tipografía

1. Abra **Ajustes › Diseño**.
2. En **Colores y tipografía**, indique **Color principal**, **Color secundario** y **Color terciario** en formato `#rrggbb` o use el selector junto a cada campo. Deje el campo vacío para conservar el color del tema.
3. En **Tipografía**, elija **Tipografía del proyecto**, **Tipografía del sistema** o **Tipografía con serifa**.
4. Compare **Vista previa clara** y **Vista previa oscura**. Junto a cada color verá su contraste y si cumple el nivel AA (4,5:1).
5. Pulse **Guardar**.

Si falta contraste, el recuadro «Contraste corregido automáticamente» detalla los ajustes que aplica el sitio. Si aparece «Con estos colores no se alcanza el contraste necesario», tendrá que elegir otros colores.

### Editar y publicar un texto legal

1. Abra **Ajustes › Aviso legal y privacidad**.
2. En **Textos legales**, localice **Aviso legal**, **Política de privacidad** o **Condiciones generales** y elija el idioma.
3. Edite **Título** y **Texto (Markdown)**. El título ya encabeza la página, así que ninguna línea del texto debe empezar por `#`.
4. Use **Marcadores** para insertar los datos actuales del propietario del sitio web. Escriba cada marcador entre llaves dobles, tal como aparece en la lista.
5. Pulse **Guardar borrador**.
6. Pulse **Mostrar vista previa** para ver cómo quedará el borrador guardado en el sitio.
7. Pulse **Publicar** y confirme con **Publicar**. El nuevo texto sustituirá al anterior de inmediato.

Un comentario es una nota dentro del texto que los visitantes no ven. Empieza por `<!--` y termina en `-->`. Si falta el final, el sitio muestra todos los comentarios de ese texto y aparece un aviso encima de la vista previa. En ese caso, añada `-->` al final del comentario, guarde el borrador y revise de nuevo la vista previa antes de publicar.

Cada idioma tiene un texto independiente. Repita los pasos en todos los idiomas que ofrezca el sitio.

### Mostrar las condiciones y el aviso de plantilla

1. Abra **Ajustes › Aviso legal y privacidad**.
2. En **Páginas legales**, marque **Mostrar condiciones generales**. Antes debe existir un texto de condiciones en el idioma predeterminado.
3. Marque o desmarque **Mostrar el aviso de plantilla en las páginas legales**.
4. Pulse **Guardar**.

### Activar el aviso de cookies

1. Abra **Ajustes › Aviso legal y privacidad**.
2. En **Aviso de cookies**, active **Mostrar aviso de cookies**.
3. Si lo desea, escriba un texto propio de hasta 400 caracteres por idioma. Si deja un campo vacío, se usará el texto predeterminado.
4. Pulse **Guardar**.

El aviso enlaza con la política de privacidad. Los vídeos externos solo se cargan cuando el visitante da su consentimiento. Si ha redactado su propia política de privacidad, adáptela para explicar el aviso y la carga de vídeos.

### Proteger los formularios contra el spam

1. Abra **Ajustes › Protección de formularios**.
2. En **Protección contra spam**, elija para **Prueba de verificación** una de estas opciones: **Desactivada**, **En el formulario de contacto** o **En todos los formularios**.
3. En **Palabras de spam**, escriba un término en **Nueva palabra de spam** y pulse **Añadir**. Las solicitudes que contengan alguna de esas palabras se marcarán como spam. Para quitar una palabra, pulse el botón de eliminación que la acompaña.
4. Pulse **Guardar** en ese apartado.
5. En **Presupuestos**, introduzca números enteros en **Solicitudes aceptadas por hora** y **Correos en espera como máximo**. Pulse **Guardar**.

El límite **Correos enviados por hora** está en **Correo › Ajustes**, véase [Correo](email.md).

### Fijar la duración de las sesiones del personal

1. Abra **Ajustes › Seguridad**.
2. En **Mantener la sesión iniciada**, indique **Días con la sesión iniciada**. Puede elegir entre 1 y 365 días. El valor predeterminado es 14.
3. Pulse **Guardar**.

Más abajo, en **Dispositivos conectados**, verá los dispositivos de su propia cuenta. **Cerrar sesión** termina una sesión concreta. **Cerrar sesión en los demás dispositivos** mantiene abierta únicamente la actual.

## Estados y su significado

Cada texto legal muestra una de estas indicaciones por idioma:

- **Texto inicial** indica que aún no ha publicado ningún texto. Se muestra el que venía con el sitio.
- **Borrador pendiente** indica que hay un borrador guardado sin publicar.
- **Publicado** indica que el sitio muestra su texto.

En **Todos los ajustes**, si la tarjeta **Aviso legal y privacidad** muestra «Por revisar: 1», hay un borrador que ya no se puede publicar. Desde que se inició ese borrador se ha publicado una versión más reciente.

En **Ajustes de los módulos**, cada módulo figura como **Activado**, **Desactivado** o **Siempre activo**. Para los inactivos verá «Active el módulo para cambiar sus ajustes» y un enlace a **Módulos**.

## Errores y cómo corregirlos

- Si publicó un texto legal antes de tiempo, ábralo, corríjalo, guarde el borrador y vuelva a publicar.
- Si aparece «Este borrador ya no se puede publicar», alguien ha publicado una versión más reciente. Pulse **Continuar como nuevo borrador**, compare el borrador con el texto publicado e incorpore lo que necesite.
- Si aparece «Otra persona ha cambiado este texto», no se ha guardado nada. Copie su texto, pulse **Recargar el texto actual** y vuelva a añadir los cambios.
- Si aparece «Se desconoce el resultado del guardado», sus cambios siguen en la página. Pulse **Reintentar guardado** o compruebe qué se guardó con **Recargar datos guardados**. Al volver a cargar los datos se sustituye el borrador.
- Si desactivó un idioma por error, vuelva a marcarlo en **Idiomas activos** y guarde los cambios.
- Si el filtro retiene solicitudes legítimas, quite el término correspondiente de **Palabras de spam** y libere la solicitud en **Solicitudes de contacto** (véase [Contacto](contact.md)).

## Ajustes relacionados

Cada módulo tiene sus propios ajustes. Consulte [Contacto](contact.md) para el formulario de contacto y los capítulos de [Correo](email.md), [Boletín](newsletter.md), [Blog](blog.md), [Comentarios](comments.md), [Clientes](customers.md) y [Estadísticas](statistics.md) para los demás módulos. Solo la administración puede activar o desactivar módulos en **Módulos**. Las cuentas del personal están en [Usuarios](accounts.md).

Volver al [índice del manual](README.md).
