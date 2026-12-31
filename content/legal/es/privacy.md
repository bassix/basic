<!-- Template, not legal advice. Adapt to the operator and obtain qualified legal review before publication. -->

# Política de privacidad

Este modelo explica el tratamiento estándar de {{site.siteName}} conforme al RGPD para un operador establecido en Alemania. Antes de publicarlo, complete todos los campos señalados y adapte el texto al alojamiento, los servicios de correo, las finalidades y las prácticas de supresión reales. Los campos vacíos del operador no sustituyen la información obligatoria.

## Responsable del tratamiento y contacto de protección de datos

| Dato | Información |
|---|---|
| Responsable del tratamiento | {{operator.public.legalName}} |
| Calle y número | {{operator.public.address.street}} {{operator.public.address.houseNumber}} {{operator.public.address.addressSuffix}} |
| Código postal y ciudad | {{operator.public.address.postalCode}} {{operator.public.address.city}} |
| País | {{operator.public.address.countryCode}} |
| Delegado de protección de datos, si ha sido designado | {{operator.public.details.dpoName}} |
| Correo electrónico | {{operator.public.email}} |
| Teléfono | {{operator.public.phone}} |
| Móvil | {{operator.public.mobile}} |
| WhatsApp, si se ofrece | {{operator.public.whatsapp}} |

Los datos de contacto electrónicos se transmiten de forma enmascarada para limitar su recopilación automatizada y se muestran mediante JavaScript después de cargar la página. [COMPLETAR SI PROCEDE: datos de contacto del delegado de protección de datos designado.]

## Alojamiento y registros del servidor

Para ofrecer este sitio web y protegerlo frente a ataques, la infraestructura trata datos de conexión, incluida la dirección IP, el método de solicitud, la ruta solicitada, el estado de respuesta y datos técnicos sobre los tiempos. La dirección registrada en los registros puede ser la dirección de conexión de un proxy o la dirección del visitante, según la configuración del despliegue. El tratamiento de direcciones IP no es automáticamente anónimo. A continuación se especifican los campos reales de los registros y los plazos de supresión.

La base jurídica es el artículo 6, apartado 1, letra f), del RGPD: nuestro interés en mantener un sitio web seguro y fiable. El formato estándar del registro de acceso omite los parámetros de consulta; los registros adicionales de alojamiento, errores y seguridad dependen del entorno real.

| Dato | Información |
|---|---|
| Proveedor de alojamiento | {{operator.public.details.hostingProvider}} |
| País de alojamiento | {{operator.public.details.hostingCountry}} |
| Registros, datos y conservación reales | [COMPLETAR: cada destino de registro, los datos recogidos, el plazo de conservación justificado y el procedimiento de supresión.] |

## Cookies y almacenamiento local

La aplicación estándar almacena la información siguiente para las preferencias o el acceso autorizado. El § 25 del TDDDG también se aplica al almacenamiento local. El acceso estrictamente necesario para una función solicitada expresamente puede estar comprendido en el § 25, apartado 2, número 2, del TDDDG; en los demás casos se requiere consentimiento previo. Debe evaluarse si la excepción cubre una preferencia persistente concreta teniendo en cuenta el servicio real y el periodo de almacenamiento. La ausencia de publicidad no supone una exención general del consentimiento.

| Nombre | Finalidad y activación | Periodo de almacenamiento |
|---|---|---|
| `bx_scheme` | Cookie; visitantes que eligen modo claro u oscuro; recuerda la apariencia (el modo del sistema la elimina) | 1 año |
| `bx_theme` | Cookie; visitantes que eligen un tema de color; recuerda la apariencia | 1 año |
| `bx_lang` | Cookie; visitantes que eligen el idioma del sitio; recuerda el idioma | 1 año |

<!-- cookie-notice -->
| `bx_consent` | Cookie; visitantes que guardan el aviso; recuerda su versión y la elección de medios externos | 180 días |
<!-- /cookie-notice -->

| `__Host-bx_session` | Cookie; cuentas que inician sesión; mantiene el acceso autorizado | Hasta finalizar la sesión del navegador; límite de inactividad del servidor de 12 horas |
| `bx_session` | Cookie; alias de desarrollo de __Host-bx_session para cuentas que inician sesión por HTTP; mantiene el acceso autorizado | Hasta finalizar la sesión del navegador; límite de inactividad del servidor de 12 horas |
| `__Host-bx_remember` | Cookie; cuentas que eligen «recordarme» al iniciar sesión; restablece el acceso autorizado | Duración configurada por el operador, 14 días por defecto; se renueva con el uso |
| `__Host-bx_customer` | Cookie; clientes que inician sesión en el área de clientes, si el sitio ofrece una; mantiene el acceso autorizado | Hasta finalizar la sesión del navegador; límite de inactividad del servidor de 12 horas |
| `bx_customer` | Cookie; alias de desarrollo de la cookie del área de clientes para clientes que inician sesión por HTTP; mantiene el acceso autorizado | Hasta finalizar la sesión del navegador; límite de inactividad del servidor de 12 horas |
| `__Host-bx_customer_remember` | Cookie; clientes que eligen «mantener la sesión iniciada» al iniciar sesión en el área de clientes; restablece el acceso autorizado | Duración configurada por el operador, 14 días por defecto; se renueva con el uso |
| `bx_admin_lang` | Almacenamiento local; visitantes de administración que eligen un idioma o siguen un enlace del sitio con idioma; recuerda el idioma administrativo | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_admin_sidebar:*` | Almacenamiento local; visitantes de administración que contraen la barra lateral; recuerda la disposición de navegación | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_admin_hints:*` | Almacenamiento local; personal conectado que abre o cierra consejos; recuerda los consejos abiertos por cuenta | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_media_view:*` | Almacenamiento local; personal conectado que elige cuadrícula o lista de medios; recuerda la vista por cuenta | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_media_page_size:*` | Almacenamiento local; personal conectado que elige el tamaño de página de medios; recuerda los elementos por página y cuenta (clave antigua de Media) | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_admin_list_page_size:*` | Almacenamiento local; cuando el personal con sesión iniciada cambia los ajustes de una lista; guarda por lista y cuenta el número de elementos por página y, si la lista lo permite, la densidad de filas y las columnas ocultas | Hasta su eliminación o el borrado del almacenamiento del navegador |
| `bx_listing_view` | Almacenamiento local; visitantes que eligen cuadrícula o lista del blog o noticias; recuerda la presentación | Hasta su eliminación o el borrado del almacenamiento del navegador |

[COMPLETAR: documente la excepción de almacenamiento aplicable u obtenga consentimiento antes de cualquier almacenamiento que lo requiera; incluya las cookies y el almacenamiento adicionales de las extensiones del proyecto.] Puede eliminar o restringir el almacenamiento mediante su navegador. Bloquear las cookies necesarias puede impedir el inicio de sesión; bloquear el almacenamiento de preferencias puede impedir que se recuerden sus opciones. El tratamiento necesario de datos personales se basa en el artículo 6, apartado 1, letra f), o en el artículo 6, apartado 1, letra b), cuando sea necesario para su contrato; el tratamiento basado en consentimiento utiliza el artículo 6, apartado 1, letra a).

## Fuentes tipográficas y servicios adicionales

La aplicación estándar sirve sus fuentes desde este sitio web y no incluye rastreadores publicitarios ni servicios de medición de audiencia. Si se utilizan servicios del proveedor de alojamiento o extensiones del proyecto, deben describirse por separado. [COMPLETAR SI PROCEDE: analítica real, servicios integrados y la información sobre consentimiento y destinatarios.]

## Solicitudes de contacto y comunicaciones

Cuando utiliza el formulario de contacto u otros canales ofrecidos, tratamos la información que facilita, incluidos su nombre, datos de contacto, asunto, mensaje, idioma y cualquier campo adicional del formulario, para gestionar la solicitud y responderle. Los campos marcados como obligatorios son necesarios para ese canal; sin ellos no se puede enviar el formulario. El resto de la información es voluntaria. Evite enviar información sensible sin acordar antes un canal adecuado.

Si la solicitud es necesaria para un contrato con usted o para medidas precontractuales solicitadas por usted, la base jurídica es el artículo 6, apartado 1, letra b). Para otras consultas se aplica el artículo 6, apartado 1, letra f), por nuestro interés en responder a las comunicaciones. Cuando proceda, las obligaciones legales de conservación se basan en el artículo 6, apartado 1, letra c). Los mensajes pueden almacenarse en la aplicación y transmitirse al equipo responsable a través de nuestro servicio de correo. Si está activada, puede enviarse una confirmación opcional. Eliminar un registro de la aplicación no elimina por sí mismo las copias de los buzones de correo ni de las copias de seguridad.

## Protección frente al spam y el uso indebido

Para limitar los envíos automatizados, los mensajes duplicados y los inicios de sesión no autorizados, tratamos datos de conexión, tiempos de solicitud, tokens de formulario, contadores y valores hash con clave derivados de datos del cliente y del mensaje. Esos valores hash no son automáticamente anónimos. Las comprobaciones de seguridad pueden limitar, rechazar o retener una solicitud para revisarla. Si no se puede enviar un mensaje legítimo, utilice otro canal de contacto indicado arriba. La base jurídica es el artículo 6, apartado 1, letra f), para proteger la disponibilidad, las cuentas y los destinatarios frente a abusos.

## Cuentas invitadas, inicio de sesión y comprobación de contraseñas

Para las personas usuarias invitadas tratamos identificadores de cuenta, nombres, datos de contacto profesionales, permisos, estado de la cuenta, datos de sesión y eventos de seguridad. Los datos iniciales pueden proceder de un administrador autorizado o de la organización que le invita, y no directamente de usted. Los mensajes de invitación y restablecimiento de contraseña se envían a la dirección de la cuenta. Las contraseñas y los tokens de enlace se almacenan como hashes; la sesión identifica a una persona usuaria autorizada.

La base jurídica relacionada con la cuenta depende de la relación real: artículo 6, apartado 1, letra b), cuando sea necesario para un contrato con la persona; la normativa laboral aplicable cuando corresponda; y artículo 6, apartado 1, letra f), para proteger y administrar el acceso autorizado. [COMPLETAR: relación aplicable, base jurídica exacta del tratamiento de la cuenta, organización de origen y plazo de conservación; facilite a los destinatarios de invitaciones la información exigida por el artículo 14.]

Al establecer o cambiar una contraseña, la comprobación predeterminada consulta Pwned Passwords, gestionado por Superlative Enterprises Pty Ltd, Australia. Nuestro servidor envía únicamente los cinco primeros caracteres de un hash de contraseña, no la contraseña, el hash completo ni el correo electrónico de la cuenta. El proveedor recibe la solicitud del servidor y sus metadatos de conexión; no se trata de una conexión directa desde su navegador. La finalidad es proteger las cuentas frente a contraseñas cuya filtración ya se conoce, con arreglo al artículo 6, apartado 1, letra f). [COMPLETAR: configuración real del servicio, lugares de tratamiento del proveedor y garantías aplicables para las transferencias internacionales.] Información del proveedor: [Información de privacidad de Pwned Passwords](https://haveibeenpwned.com/Privacy).

## Destinatarios y tratamiento internacional

Entre los destinatarios pueden figurar el personal autorizado, los proveedores de alojamiento y correo y el proveedor de comprobación de contraseñas descrito arriba. Cuando un proveedor actúa como encargado del tratamiento, se requiere un acuerdo conforme al artículo 28. Las comunicaciones exigidas por ley se evalúan por separado. Si utiliza un servicio de mensajería de terceros que se ofrezca, ese servicio también trata sus datos; el correo electrónico o el formulario de contacto son alternativas.

[COMPLETAR: identifique al proveedor real de correo y a los demás destinatarios, sus finalidades y lugares de tratamiento, incluido cualquier servicio de mensajería ofrecido. Para cada transferencia de datos personales fuera del EEE, indique la decisión de adecuación aplicable u otro mecanismo lícito, como las garantías aplicables del artículo 46, y cómo obtener una copia. No presuponga que el uso de hashes por un proveedor o una dirección de alojamiento en la UE excluya el tratamiento internacional.]

## Conservación y supresión

La conservación depende de la finalidad, las comunicaciones pendientes, las obligaciones legales de conservación y la necesidad de formular, ejercer o defender reclamaciones. El calendario siguiente también incluye las copias en buzones de correo y los periodos restringidos de conservación de copias de seguridad. [COMPLETAR: determine, justifique y aplique los periodos reales antes de publicar.]

| Datos | Plazo o criterio de supresión |
|---|---|
| Registros de acceso, errores y seguridad | [COMPLETAR: plazos reales y supresión.] |
| Solicitudes de contacto ordinarias y correspondencia | [COMPLETAR: plazo desde la resolución definitiva; indique las obligaciones de conservación aplicables y cualquier conservación posterior restringida.] |
| Spam en cuarentena | El spam se mueve a la papelera 30 días después de su recepción. Al restaurarlo, el plazo de 30 días vuelve a empezar. Solo el operador lo elimina definitivamente al vaciar la papelera. |
| Registros de la cola de correo fallidos | 90 días desde su creación; la supresión depende de que se ejecute la tarea programada de limpieza; no incluye el correo aceptado ni las copias en buzones |
| Cuentas, invitaciones y registros de restablecimiento | [COMPLETAR: ciclo de vida de la cuenta y supresión de registros utilizados, caducados o revocados; la caducidad del enlace por sí sola no supone su supresión.] |
| Sesiones, buzones de correo y copias de seguridad | [COMPLETAR: limpieza del servidor, plazos de los buzones, rotación de copias de seguridad y tratamiento de los datos eliminados que se restauren.] |

[COMPLETAR: confirme que el planificador de tareas está realmente activo y que estas tareas de limpieza se ejecutan en el entorno desplegado.]

## Sus derechos

Sujeto a las condiciones aplicables, puede solicitar el acceso, la rectificación, la supresión y la limitación del tratamiento conforme a los artículos 15 a 18 del RGPD. El artículo 20 prevé la portabilidad de los datos para el tratamiento automatizado pertinente basado en el consentimiento o en un contrato. Si el tratamiento se basa en el consentimiento, puede retirarlo para el futuro sin que ello afecte a la licitud del tratamiento anterior. Contacte con el responsable del tratamiento mediante los canales indicados arriba; por regla general, las solicitudes se responden en el plazo de un mes, con una prórroga motivada cuando lo permita el artículo 12.

**Derecho de oposición:** conforme al artículo 21, puede oponerse, por motivos relacionados con su situación particular, al tratamiento basado en intereses legítimos. Dejaremos de tratar los datos salvo que concurran los motivos legales para continuar, incluidos motivos imperiosos que prevalezcan o la formulación, el ejercicio o la defensa de reclamaciones.

## Reclamaciones y decisiones automatizadas

Puede presentar una reclamación ante una autoridad de protección de datos conforme al artículo 77, en particular en el Estado miembro de su residencia habitual o trabajo o donde se haya producido la presunta infracción. [COMPLETAR: nombre y sitio web de la autoridad competente.] No es necesario que contacte primero con nosotros.

[COMPLETAR POR EL OPERADOR: confirme si, en el despliegue real, se toman decisiones exclusivamente automatizadas que produzcan efectos jurídicos o efectos igualmente significativos en virtud del artículo 22.] Los filtros contra abusos y las comprobaciones de contraseñas toman decisiones técnicas de seguridad; la elaboración de perfiles específica del proyecto o las decisiones automatizadas significativas requieren una evaluación aparte e información adicional. Revise este aviso siempre que cambien los servicios o el tratamiento.

<!-- section:newsletter -->

## Boletín informativo

Enviamos novedades por correo electrónico únicamente con su consentimiento (artículo 6, apartado 1, letra a del RGPD). Tratamos su dirección de correo, nombre opcional, idioma y temas elegidos. La doble confirmación exige confirmar el enlace del mensaje de confirmación antes de recibir el boletín.

Puede cambiar o eliminar su nombre en el centro de preferencias. Tras la baja, el nombre se conserva mientras se mantenga el registro de suscripción; la supresión del registro elimina también el nombre.

El registro de consentimiento conserva la solicitud, confirmación y retirada, su fecha, finalidad, idioma, origen y versión del texto de consentimiento (huella del texto exacto mostrado). También registra cambios de temas. No contiene dirección IP, agente de usuario ni sus huellas.

Usamos la dirección hasta que retire su consentimiento. Los registros sin confirmar se mueven a la papelera 14 días después del último mensaje de confirmación; los registros web sin mensaje enviado después de 7 días y las importaciones equivalentes después de 56 días. El operador los elimina después de forma permanente de la papelera. Para quienes confirmaron al menos una vez, la prueba del consentimiento se conserva tras la retirada hasta su supresión. [COMPLETAR: Definir y aplicar el plazo de conservación de pruebas tras la retirada y confirmar el planificador de limpieza.]

Cada boletín incluye un enlace de baja con un clic y un enlace al centro de preferencias para cambiar idioma y temas o retirar el consentimiento. La retirada no afecta a la licitud del tratamiento previo. No medimos aperturas ni clics del boletín.

Encargado del envío/retransmisor: {{operator.public.details.hostingProvider}}. [COMPLETAR: Verificar el proveedor de correo real, contrato de tratamiento, ubicaciones y garantías de transferencias fuera del EEE; sustituir el proveedor si difiere del alojamiento.]

<!-- /section:newsletter -->

<!-- section:customers -->

## Cuenta de cliente

Al registrarse guardamos su dirección de correo electrónico, nombre opcional, idioma y fecha de registro para gestionar su cuenta (art. 6, apdo. 1, letra b del RGPD). El hash de su contraseña solo se guarda cuando confirma su dirección y elige una contraseña; las horas de inicio de sesión se registran al acceder. Una cookie de sesión estrictamente necesaria mantiene su sesión iniciada.

Una inscripción sin confirmar se traslada a la papelera tras 14 días. Su restauración inicia un nuevo plazo de confirmación de 14 días. Trasladar una cuenta a la papelera no borra sus datos. Conservamos los datos hasta que el operador los elimina definitivamente de la papelera; puede ponerse en contacto con nosotros para solicitar su supresión. Ninguna regla programada elimina una cuenta.

### Direcciones guardadas

Guardamos sus direcciones postales y números de teléfono opcionales para que pueda gestionar su libreta de direcciones.

Puede descargar estos datos y eliminar direcciones individuales. Al cerrar su cuenta se eliminan su ficha de cliente y sus direcciones guardadas.

<!-- /section:customers -->

<!-- section:comments -->

## Comentarios en las entradas

Al comentar, tratamos su nombre, su dirección de correo si participa como visitante, el texto y la fecha. Los comentarios de clientes se vinculan a la cuenta sin copiar la dirección de correo al comentario. La moderación facilita el diálogo y previene abusos sobre la base de nuestro interés legítimo, art. 6.1.f del RGPD. Tras la aprobación se publican el nombre, el texto y la fecha; el correo del visitante y los identificadores de cuenta nunca son públicos. No guardamos direcciones IP ni sus resúmenes con el comentario.

Los comentarios, incluido el correo del visitante, se conservan hasta que el operador elimine el comentario. Cerrar los comentarios o moverlos a spam o a la papelera no borra los datos. Puede oponerse al tratamiento, solicitar acceso, rectificación o supresión, o denunciar un comentario mediante los datos de contacto de esta política.

<!-- /section:comments -->
