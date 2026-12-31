# Inicio rápido

Esta guía le lleva desde el primer inicio de sesión hasta su primera página publicada. Está escrita para quien pone en marcha el sitio web. Para seguirla necesita una cuenta con el perfil **Administración**.

Siga los diez pasos por orden. Cada uno indica su objetivo, el lugar del área de administración donde se hace, el resultado y el capítulo con los detalles.

En los pasos aparecen tres roles: el propietario del sitio web, la administración y el servicio técnico. [Quién hace qué](README.md#quién-hace-qué) los explica. Los pasos 3, 4, 8 y 10 necesitan a la administración, y cada uno lo indica.

Tenga a mano lo siguiente:

- La dirección del área de administración: la de su sitio web con `/admin/` al final.
- Su acceso: una invitación por correo electrónico, o bien una dirección de correo y una contraseña que le haya dado el servicio técnico.
- Los datos del propietario del sitio web para el pie de página y el aviso legal: nombre, forma jurídica, dirección postal, teléfono y dirección de correo.
- Los datos de acceso del buzón desde el que su sitio web envía correos: servidor, puerto, nombre de usuario y contraseña. Se los facilita su proveedor de correo.
- Una imagen en formato JPEG, PNG o WebP y el texto de su primera página.

## Tareas

### Paso 1: iniciar sesión

Objetivo: ha iniciado sesión, el área de administración está en su idioma y solo usted conoce su contraseña.

Dónde: la página de inicio de sesión del área de administración.

1. Si ha recibido una invitación por correo, abra el enlace que contiene. En la página **Aceptar invitación**, escriba una contraseña en **Nueva contraseña** y pulse **Establecer contraseña**. Se abre la página **Iniciar sesión**.
2. Si no tiene invitación, abra la dirección del área de administración para llegar a la página **Iniciar sesión**.
3. Rellene **Correo electrónico** y **Contraseña** y pulse **Iniciar sesión**.
4. Si el área de administración aparece en otro idioma, seleccione su avatar arriba a la derecha, después **Idioma** y por último su idioma.
5. Si otra persona le ha comunicado la contraseña, cámbiela ahora. Seleccione su avatar y después **Mi perfil**. Pulse **Cambiar contraseña**, rellene **Contraseña actual** y **Nueva contraseña** y vuelva a pulsar **Cambiar contraseña**. Después sigue en la página **Mi perfil**. Pulse **Panel** en la barra lateral.

Resultado: ve la página **Panel**.

El enlace de una invitación es válido durante 48 horas. Más información: [Iniciar sesión](README.md#iniciar-sesión) y [Editar su propio perfil](accounts.md#editar-su-propio-perfil).

### Paso 2: orientarse

Objetivo: sabe dónde están las áreas, la ayuda y su sitio web.

Dónde: **Panel**.

1. Fíjese en la barra lateral, a la izquierda. En la parte de arriba están las áreas de uso diario, como **Contenido**, **Medios** y **Contacto**. Debajo de la línea están **Correo**, **Usuarios**, **Ajustes** y **Módulos**.
2. Pulse **Ayuda** junto al título de la página. El manual se abre por el capítulo de la página en la que está.
3. Pulse **Ver el sitio web** en la barra superior. Su sitio web público se abre en otra pestaña.
4. Seleccione el campo **Buscar o ir a…** o pulse Ctrl K (⌘K en Mac). El buscador encuentra páginas del área de administración, ajustes y contenidos.

Resultado: llega a cualquier área desde la barra lateral o desde el buscador.

Más información: [Orientarse en el área de administración](help.md#orientarse-en-el-área-de-administración).

### Paso 3: introducir el nombre y el propietario del sitio web

Objetivo: el nombre del sitio web es correcto, el pie de página y el aviso legal muestran los datos del propietario y las solicitudes de contacto llegan al buzón adecuado.

Dónde: **Ajustes › Sitio web**. Solo la administración puede abrir esta página.

1. En el apartado **Sitio**, escriba el nombre en **Nombre del sitio**. Compruebe **Idioma predeterminado** e **Idiomas activos**. Pulse **Guardar** en ese apartado. Mientras no haya cambiado nada, **Guardar** no se puede pulsar y no hay nada que guardar.
2. Baje hasta **Propietario del sitio web**. Rellene **Empresa**, **Personas y funciones**, **Dirección** y **Contactos públicos**.
3. En **Destinatarios internos**, indique una dirección en **Destinatarios de las solicitudes de contacto** y otra en **Destinatarios de los avisos del sistema**. Con **Añadir dirección** puede incluir más.
4. En **Datos legales**, rellene lo que corresponda al propietario, por ejemplo **Número de registro** o **NIF-IVA**.
5. Revise la **Vista previa**. Muestra el pie de página y el aviso legal con los datos que ha introducido.
6. Pulse **Guardar** al final del formulario.

Resultado: el pie de página y el aviso legal del sitio web muestran los datos. Las direcciones internas nunca aparecen allí.

Más información: [Introducir los datos del propietario del sitio web](website.md#introducir-los-datos-del-propietario-del-sitio-web).

### Paso 4: configurar el envío de correos

Objetivo: su sitio web puede enviar por correo invitaciones, respuestas a solicitudes de contacto y avisos.

Dónde: **Correo › Ajustes**. Solo la administración puede abrir esta página.

1. En el apartado **Cuenta remitente**, dentro de **Identidad de la cuenta**, rellene **Nombre de la cuenta** y **Nombre del remitente**. Este último es el que ven los destinatarios.
2. En **Correo saliente (SMTP)**, introduzca los datos de su proveedor de correo: **Servidor**, **Puerto**, **Seguridad de conexión**, **Nombre de usuario** y **Nueva contraseña**.
3. Pulse **Guardar** al final de cada apartado que haya modificado.
4. En **Verificación SMTP**, pulse **Verificar y activar SMTP**.
5. En **Enviar un correo de prueba**, elija en **Correo del destinatario** una de las direcciones del paso 3 y pulse **Enviar prueba**.
6. Abra **Correo › Bandeja de salida**. El correo de prueba está en la pestaña **Enviados**.

Resultado: aparece el mensaje «La verificación SMTP se completó y esta cuenta ya está seleccionada». El correo de prueba ha llegado a su buzón.

Si el apartado ya indica **Conexión verificada**, la cuenta está configurada. En ese caso, envíe solo el correo de prueba. Más información: [Configurar la cuenta remitente](email.md#configurar-la-cuenta-remitente).

### Paso 5: revisar el aviso legal y la política de privacidad

Objetivo: los textos legales de su sitio web son correctos antes de que lleguen los visitantes.

Dónde: **Ajustes › Aviso legal y privacidad**.

1. En **Textos legales**, mire el estado de **Aviso legal** y de **Política de privacidad** en cada idioma. Si el estado es **Texto inicial**, el sitio web muestra el texto con el que se entregó, completado con los datos del paso 3.
2. Elija un texto legal en un idioma y léalo.
3. Corrija **Título** y **Texto (Markdown)** si algo no es correcto. Después pulse **Guardar borrador** en cualquier caso, aunque deje el texto tal como está. Un texto entregado con el sitio web todavía no es un borrador. Sin borrador no hay vista previa y **Publicar** no se puede pulsar.
4. Pulse **Mostrar vista previa** y revise el borrador.
5. Pulse **Publicar** y confirme con **Publicar**.
6. Repita estos pasos en cada idioma de su sitio web.

Resultado: en **Textos legales**, el aviso legal y la política de privacidad muestran **Publicado** con la fecha en cada idioma de su sitio web.

Los textos que vienen con el sitio web son plantillas. Encargue su revisión a un abogado antes de abrir el sitio web al público. Más información: [Editar y publicar un texto legal](website.md#editar-y-publicar-un-texto-legal).

### Paso 6: subir una imagen y describirla

Objetivo: su imagen está en la biblioteca de medios y tiene una descripción.

Dónde: **Medios**.

1. Pulse **Subir archivos** o arrastre el archivo a la zona indicada.
2. Espere a que la lista **Subidas** muestre **Lista**.
3. Pulse **Mostrar detalles** en la imagen.
4. Elija el **Idioma**. Rellene **Título** y **Texto alternativo**. El texto alternativo dice qué muestra la imagen. Se lee en voz alta a quienes no pueden verla.
5. Pulse **Guardar**.

Resultado: la imagen lleva la marca **No publicada**. Los visitantes aún no la ven. La publicará en el paso 8, junto con la página.

Más información: [Subir archivos](media.md#subir-archivos) y [Describir una imagen](media.md#describir-una-imagen).

### Paso 7: redactar su primera página

Objetivo: su página está guardada con un texto y una imagen.

Dónde: **Contenido › Páginas**.

1. Pulse **Nuevo**. En el cuadro de diálogo **Elegir el tipo de contenido**, elija **Crear página**.
2. Abra la pestaña del idioma en el que escribe. Rellene **Título**, **Identificador URL** y **Descripción breve**.
3. En **Bloques**, elija **Texto** como **Tipo de bloque** y pulse **Añadir bloque**. Escriba su texto en el campo **Texto**.
4. Elija **Imagen** como **Tipo de bloque** y pulse **Añadir bloque**. Pulse **Elegir de la mediateca** y seleccione la imagen del paso 6 con **Usar imagen**.
5. Pulse **Guardar**.
6. Revise los bloques con **Vista previa**. **Volver a editar** le devuelve al formulario.

Resultado: la página tiene el estado **Borrador**. Los visitantes aún no la ven.

Más información: [Crear una página](content.md#crear-una-página).

### Paso 8: ubicar la página en la estructura y publicarla

Objetivo: la página tiene una dirección y es pública.

Dónde: la página abierta en **Contenido › Páginas**. Solo la administración puede ubicar una página. También puede publicarla quien tiene el perfil **Redacción**.

1. En el apartado **¿Dónde aparece?**, pulse **+ Ubicar en estructura…**.
2. En **Área de menú**, elija el menú al que pertenece la página, por ejemplo la navegación principal. Indique la **Entrada principal** y la **Posición**.
3. Revise la **Vista previa de la dirección** y pulse **Ubicar**.
4. Pulse **Publicar** en la parte superior de la página.
5. Si el cuadro de diálogo menciona su imagen, pulse **Publicar con 1 imagen**. Así se publica también la imagen. Si no menciona ninguna, pulse **Confirmar**.

Resultado: la página tiene el estado **Publicada**. Aparece en el menú que ha elegido y los visitantes llegan a ella por la dirección que mostraba la vista previa.

Más información: [Colocar una página en el menú (administración)](content.md#colocar-una-página-en-el-menú-administración) y [Publicar una página](content.md#publicar-una-página).

### Paso 9: comprobar el sitio web y el formulario de contacto

Objetivo: ha visto lo que ven los visitantes. Una solicitud le llega a usted y su respuesta llega a quien la envió.

Dónde: **Ver el sitio web** y después **Contacto › Solicitudes de contacto**. Además de la administración, el perfil **Servicio de contacto** puede contestar solicitudes.

1. Pulse **Ver el sitio web** en la barra superior. Abra su página nueva. Compruebe el texto, la imagen, el pie de página y el aviso legal.
2. Abra el formulario de contacto de su sitio web. Envíe una solicitud de prueba con una dirección de correo suya.
3. Vuelva al área de administración. En la barra lateral, un número junto a **Solicitudes de contacto** cuenta las solicitudes nuevas. Los destinatarios del paso 3 reciben además un correo.
4. Abra **Contacto › Solicitudes de contacto** y después la solicitud. Escriba su respuesta en el campo **Respuesta** y pulse **Enviar y marcar como resuelta**.
5. Consulte el buzón de la dirección que ha usado: allí está la respuesta.

Resultado: la página, el formulario de contacto y el correo funcionan juntos.

Más información: [Leer y contestar una solicitud](contact.md#leer-y-contestar-una-solicitud).

### Paso 10: invitar a otra persona del equipo

Objetivo: una segunda persona puede iniciar sesión y encargarse de sus tareas.

Dónde: **Usuarios**. Solo la administración puede abrir esta página.

1. Pulse **Invitar a un empleado**.
2. Escriba la **Dirección de correo electrónico**. Si quiere, rellene **Nombre visible (opcional)**.
3. En **Idioma**, elija el idioma de la invitación y del área de administración para esa persona.
4. En **Perfiles**, marque al menos un perfil. Con **Redacción**, la persona trabaja con páginas, entradas y medios. Con **Servicio de contacto**, contesta las solicitudes de contacto. Con **Administración**, puede hacerlo todo.
5. Pulse **Enviar invitación**.

Resultado: la cuenta aparece en la lista con el estado **Pendiente**. La persona recibe un enlace y con él establece una contraseña en un plazo de 48 horas.

Más información: [Invitar a una persona del equipo](accounts.md#invitar-a-una-persona-del-equipo).

## Estados y su significado

En los diez pasos encontrará estos estados.

| Estado | Dónde | Significado |
| --- | --- | --- |
| **Conexión verificada** | **Correo › Ajustes** | El sitio web se conecta con el servidor de su proveedor de correo. |
| **Texto inicial** | **Textos legales** | El sitio web muestra el texto con el que se entregó. Aún no hay publicado ningún texto propio. |
| **No publicada** | **Medios** | La imagen está protegida. El sitio web no la muestra. |
| **Borrador** | **Contenido › Páginas** | La página está guardada y no es pública. |
| **No ubicado** | **Contenido › Páginas** | La página aún no tiene ubicación en la estructura y, por tanto, tampoco dirección. |
| **Publicada** | **Contenido › Páginas** | Los visitantes ven la página. |
| **Pendiente** | **Usuarios** | La persona está invitada y aún no ha establecido una contraseña. |

## Errores y cómo corregirlos

- El enlace de su invitación ha caducado. Pida una invitación nueva a quien le invitó.
- En la barra lateral falta un área de esta guía. Su cuenta no tiene el perfil **Administración** o el módulo está desactivado en **Módulos**.
- No se puede pulsar **Verificar y activar SMTP**. Guarde primero los cambios.
- **Correo del destinatario** no ofrece ninguna dirección. Añada una en **Destinatarios internos**, como en el paso 3.
- En la página falta **+ Ubicar en estructura…**. Solo la administración ve esta acción.
- La página está publicada y no se llega a ella por ninguna dirección. Tiene el estado **No ubicado**. Siga los tres primeros puntos del paso 8.
- La imagen no aparece en el sitio web. Ábrala en **Medios** con **Mostrar detalles** y pulse **Publicar vista previa**.
- Ha publicado demasiado pronto. Pulse **Retirar publicación** en la página. La página vuelve a ser un borrador.

## Ajustes relacionados

Después de los diez pasos puede continuar así:

- Los colores y la tipografía del sitio web se eligen en **Ajustes › Diseño**. Véase [Elegir los colores y la tipografía](website.md#elegir-los-colores-y-la-tipografía).
- Más páginas, más idiomas de una página y el menú: véase [Contenido](content.md).
- Entradas con fecha, categorías y etiquetas: véase [Blog](blog.md).
- Suscriptores y campañas: véase [Boletín](newsletter.md).
- Qué módulos usa su sitio web: véase [Módulos](README.md#módulos).

Las tareas del día a día están en [Tareas frecuentes](use-cases.md). Volver al [índice del manual](README.md).
