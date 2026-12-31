# Manual de gestión del sitio web

Este manual es para quienes llevan un sitio web en el día a día: redactan páginas y entradas, contestan solicitudes de contacto, envían el boletín o gestionan cuentas y ajustes. No hacen falta conocimientos técnicos.

## Por dónde empezar

| Su situación | Empiece aquí |
| --- | --- |
| Acaba de llegar. | [Inicio rápido](quick-start.md): diez pasos desde el primer inicio de sesión hasta su primera página publicada. |
| Busca una tarea. | [Tareas frecuentes](use-cases.md): once tareas del día a día, paso a paso, cada una con lo que verá cuando haya salido bien. |
| Una persona pregunta qué ha guardado usted sobre ella o exige que lo borre. | [Datos personales: acceso y supresión](personal-data.md): dónde buscar, qué entregar y qué borrar. |
| Busca un área. | En [Capítulos](#capítulos) encontrará un capítulo por cada área. En el área de administración, pulse **Ayuda** junto al título de una página para abrir su capítulo. |
| Hay una palabra que no conoce. | El [Glosario](#glosario), al final de esta página, explica los términos del área de administración. |

## La dirección del área de administración

El área de administración es la parte de su sitio web en la que usted trabaja. Su dirección es la del sitio web con `/admin/` al final, por ejemplo `https://www.example.com/admin/`. El servicio técnico crea la primera cuenta. La administración invita a las demás personas. [Iniciar sesión](#iniciar-sesión) describe los dos casos.

## Capítulos

- [Inicio rápido](quick-start.md): del primer inicio de sesión a la primera página publicada en diez pasos.
- [Tareas frecuentes](use-cases.md): once tareas del día a día, de una página nueva al boletín.
- [Datos personales: acceso y supresión](personal-data.md): qué hacer cuando una persona pregunta por sus datos.
- [Panel](dashboard.md): cifras principales, estado del sistema y actividad reciente.
- [Contenido](content.md): páginas, publicación y estructura del menú.
- [Blog](blog.md): entradas, categorías y etiquetas.
- [Medios](media.md): imágenes, documentos, carpetas y publicación de archivos.
- [Contacto](contact.md): solicitudes de contacto, respuestas y notas.
- [Comentarios](comments.md): moderación de los comentarios de las entradas.
- [Boletín](newsletter.md): suscriptores, listas, segmentos y campañas.
- [Clientes](customers.md): particulares, empresas y personas de contacto.
- [Área de clientes](customer-area.md): invitaciones, cuentas y registros.
- [Estadísticas](statistics.md): recuento de visitas sin cookies.
- [Correo](email.md): bandeja de salida, entrega y ajustes de envío y recepción.
- [Usuarios](accounts.md): cuentas del personal, perfiles y su propio perfil.
- [Ajustes](website.md): nombre del sitio, idiomas, diseño, textos legales y protección de formularios.
- [Guía de estilo](style-guide.md): colores, estilos de texto, bloques de página y correos en modo claro y oscuro.
- [Ayuda y orientación](help.md): el manual, la barra lateral, el buscador, las listas y los formularios.

## Quién hace qué

En este manual aparecen tres roles. Una misma persona puede tener más de uno.

El propietario del sitio web es la empresa o la persona a la que pertenece el sitio web. Sus datos figuran en el pie de página y en el aviso legal. El propietario no necesita cuenta.

La administración la forman todas las personas cuya cuenta tiene el perfil **Administración**. Puede ser el propietario, alguien de la empresa o una agencia. Estas personas pueden hacerlo todo en el área de administración, también cambiar los ajustes, las cuentas, los módulos y la estructura del menú. Cuando una tarea requiere este perfil, el manual lo indica. Si usted tiene ese perfil, «consulte a la administración» se refiere a usted.

El servicio técnico se ocupa del servidor y de la instalación de su sitio web. Crea la primera cuenta y decide lo que no se puede cambiar desde el área de administración: el logotipo, los idiomas del sitio web público, la página de inicio y los módulos instalados. Usted contacta con el servicio técnico fuera del área de administración.

## Iniciar sesión

El servicio técnico entrega a la primera persona una invitación o una dirección de correo con una contraseña. Las demás acceden por invitación: la administración le invita y usted recibe un correo con un enlace.

1. Abra el enlace de la invitación. Aparece la página **Aceptar invitación**.
2. Escriba una contraseña en **Nueva contraseña** y pulse **Establecer contraseña**. La indicación bajo el campo le dice la longitud mínima.
3. Inicie sesión con su dirección de correo y la contraseña que acaba de elegir.

El enlace de una invitación es válido durante 48 horas. Si ha caducado, pida a la administración que le invite de nuevo.

En las siguientes visitas:

1. Abra la dirección del área de administración. Aparece la página **Iniciar sesión**.
2. Rellene **Correo electrónico** y **Contraseña**.
3. Marque **Mantener la sesión iniciada** solo si el dispositivo es suyo.
4. Pulse **Iniciar sesión**.

### Si ha olvidado la contraseña

1. En la página de inicio de sesión, pulse **¿Ha olvidado su contraseña?**
2. Escriba su dirección de correo y pulse **Enviar enlace**.
3. Abra el correo y siga el enlace antes de que pasen 60 minutos. En **Establecer una nueva contraseña**, escriba la nueva contraseña y pulse **Guardar contraseña**.

Después de cambiar la contraseña, tendrá que volver a iniciar sesión en todos sus dispositivos.

## Módulos

Abra **Módulos** en la barra lateral para ver los módulos de su sitio web. Los módulos de la plataforma, como Contenido, Medios y Correo, siempre están activos. Los opcionales, como Contacto, Blog, Boletín, Clientes y Estadísticas, se pueden activar y desactivar. Solo la administración puede hacerlo.

Para activar o desactivar un módulo:

1. Abra **Módulos**.
2. Localice el módulo y pulse su interruptor.
3. Lea el cuadro de diálogo: indica qué aparecerá o desaparecerá en el sitio web y en el área de administración. Si es un módulo del proyecto, revise el texto de privacidad y los nombres de host de los proveedores indicados antes de confirmar. El texto sigue en la política de privacidad mientras el módulo conserve datos.
4. Confirme con **Activar** o **Desactivar**.

Al desactivar un módulo no se borra nada. Los datos se conservan y volverá a verlos cuando lo active de nuevo. Algunos módulos necesitan otro: Comentarios necesita Blog, de modo que al desactivar Blog también se desactiva Comentarios. Si su instalación no incluye un módulo, verá un aviso en **Módulos**, por ejemplo **No incluidos en esta instalación: Comentarios. Quien mantiene su sitio web puede cambiarlo.** Solo el servicio técnico puede añadirlo. El área de clientes nunca aparece en ese aviso: si la instalación la incluye, tiene su ficha: [Activar o desactivar el área de clientes](customers.md#activar-o-desactivar-el-área-de-clientes).

Cada ficha enlaza además con los ajustes del módulo. **Eliminar datos…** borra definitivamente los datos guardados de un módulo. Para confirmar tendrá que escribir el nombre del módulo y, si hay datos personales, también su contraseña.

## Glosario

| Término | Significado |
| --- | --- |
| Administración | El perfil que permite hacerlo todo en el área de administración, y las personas que lo tienen. Véase [Quién hace qué](#quién-hace-qué). |
| Área de clientes | La parte del sitio web donde los clientes inician sesión. No todas las instalaciones la tienen. |
| Bandeja de salida | La lista de todos los correos del sitio web. Muestra si cada uno ha salido. |
| Biblioteca de medios | Todas las imágenes y documentos, en **Medios**. |
| Bloque | Una parte de una página: texto, imagen, galería, cita, llamada a la acción o vídeo. |
| Borrador | Guardado y no público. |
| Campaña | Un envío del boletín. |
| Cliente | Un particular o una empresa que figura en **Clientes**. No es quien envía una solicitud de contacto. |
| Cuenta remitente | El buzón desde el que su sitio web envía correos. Se configura en **Correo › Ajustes**. |
| Destinatarios internos | Las direcciones que reciben las solicitudes de contacto, los avisos del sistema y los correos de prueba. Nunca se muestran en el sitio web. |
| Entrada | Un texto del blog con fecha, categorías y etiquetas. |
| Estructura | El árbol de todos los menús. Determina la dirección de una página y su lugar en un menú. |
| Identificador URL | La última parte de una dirección, por ejemplo `servicios` en `/es/servicios`. |
| Idioma predeterminado | El idioma que se usa cuando un texto o una persona no tiene uno propio. |
| Idiomas activos | Los idiomas en los que su equipo escribe y se comunica. Se eligen en **Ajustes › Sitio web**. Los idiomas del sitio web público se definen al crear el sitio. |
| Lista | En **Boletín**: un grupo de suscriptores. |
| Módulo | Una función que se activa o desactiva entera en **Módulos**. |
| Página | Una página del sitio web, formada por bloques, con un texto por idioma. |
| Panel | La primera página del área de administración, con cifras principales y actividad reciente. |
| Papelera | El lugar donde quedan los elementos retirados. No están disponibles en el sitio y se pueden restaurar. Nada se elimina automáticamente. |
| Perfil | Un conjunto de permisos. Las cuentas del personal tienen uno o varios de estos: **Administración**, **Redacción** y **Servicio de contacto**. |
| Propietario del sitio web | La empresa o la persona a la que pertenece el sitio web. Véase [Quién hace qué](#quién-hace-qué). |
| Publicación de archivos | En una imagen o un documento: puede mostrarse en el sitio web. |
| Publicar | Hacer pública una página, una entrada o un texto legal. **Retirar publicación** quita una página del sitio web. |
| Redacción | El perfil para páginas, entradas, medios, textos legales y campañas. |
| Servicio de contacto | El perfil para leer y contestar solicitudes de contacto. |
| Servicio técnico | Quien se ocupa del servidor y de la instalación de su sitio web. Véase [Quién hace qué](#quién-hace-qué). |
| Solicitud de contacto | Un mensaje enviado desde el formulario de contacto del sitio web. |
| Suscriptor | Una persona de una lista del boletín. Solo recibe campañas después de confirmar su dirección. |
| Texto alternativo | Dice qué muestra una imagen, para quienes no pueden verla. Una imagen lo necesita antes de poder publicarse. |
| Texto inicial | Un texto legal tal como se entregó con el sitio web. El sitio web lo muestra hasta que usted publique el suyo. |
| Textos legales | Aviso legal, política de privacidad y condiciones generales, cada uno con un texto por idioma. |
| Ubicación en la estructura | Lo que da a una página su dirección y su lugar en un menú. Una página que no la tiene muestra **No ubicado**. |
| Versión de idioma | Una página o una entrada en un idioma. Cada idioma se publica por separado. |

<!--
Si modifica un capítulo en inglés, actualice las mismas frases en las seis traducciones en la misma solicitud de incorporación de cambios. Mantenga el orden de los títulos, párrafos, listas y pasos. Si el cambio no requiere traducción, escriba `Handbook-no-translation: docs/handbook/blog.md` en una línea aparte de la descripción de la solicitud con la ruta real del capítulo.
-->
