# Correo

Para comprobar si salió un mensaje o volver a enviarlo, abra **Correo** al pie de la barra lateral. Aquí figuran todos los envíos del sitio, desde respuestas a solicitudes de contacto y boletines hasta invitaciones, enlaces de contraseña y avisos. Aquí también se configura el buzón desde el que el sitio envía sus correos. Hay tres apartados: **Bandeja de salida**, **Entrega** y **Ajustes**.

Las tareas de este capítulo corresponden a la administración, con una excepción: [Comprobar si se ha enviado un correo](#comprobar-si-se-ha-enviado-un-correo). Cualquier persona con acceso al área de administración puede abrir la **Bandeja de salida**. Los perfiles Redacción y Servicio de contacto solo ven el estado de los correos de su área. El perfil Administración permite además consultar destinatarios y contenido, realizar acciones y abrir **Entrega** y **Ajustes**. Si falla algún envío, junto a **Bandeja de salida** verá un aviso como «fallidos: 2».

## Tareas

### Comprobar si se ha enviado un correo

1. Abra **Correo › Bandeja de salida**.
2. Elija **Todos**, **Problemas**, **En espera** o **Enviados**. La pestaña **Copia no guardada** solo aparece cuando hay copias que requieren atención.
3. Use **Buscar destinatario o asunto**. Con el perfil Redacción o Servicio de contacto el campo se llama **Buscar asunto** y no encuentra destinatarios. En **Filtros** puede acotar la lista por **Tipo**, **Enviado desde** y **Enviado hasta**.
4. Abra el mensaje. Arriba verá el estado. La administración ve además en **Entrega** los pasos por orden cronológico. Con el perfil Redacción o Servicio de contacto aparece en su lugar «Sus permisos solo permiten ver el estado de un correo».

Si hubo algún problema, un recuadro en la parte superior explica a la administración la causa y qué hacer, por ejemplo «Compruebe la dirección del destinatario».

### Repetir un envío

1. Abra el correo en la **Bandeja de salida**.
2. Pulse **Enviar de nuevo** y confirme.
3. Para seguir el envío, pulse **Abrir el nuevo correo**.

El sitio genera otro mensaje a partir de los datos de origen. El contenido puede variar y el mensaje anterior se conserva en la lista. Si desconoce el resultado del primer envío, consulte antes al destinatario para evitar duplicados. Si los datos de origen se han eliminado permanentemente, por ejemplo un comentario, el correo no se puede volver a enviar.

### Consultar un correo enviado

Abra el mensaje y busque en **Contenido** la **Vista previa HTML** y la **Vista previa en texto sin formato**. Con **Descargar .eml** puede guardarlo en un archivo. Los correos con enlaces personales, como las invitaciones y los de recuperación de contraseña, nunca se almacenan y por eso no se puede ver su contenido. Lo mismo ocurre con el aviso sobre un comentario o una solicitud de contacto asignada cuando se elimina permanentemente el comentario, la cuenta de su autor o la solicitud: la entrada conserva el destinatario, la hora y el estado, pero ya no tiene asunto ni texto.

En **Detalles técnicos**, la administración encuentra el **ID del mensaje**, y **Copiar** lo pone en el portapapeles. Identifica este correo concreto en todos los servidores de correo. Facilíteselo a su proveedor de correo o al del destinatario y podrán localizar el mensaje en su registro. Es una serie larga de letras y cifras seguida del dominio de su dirección de remitente, por ejemplo `<01a2…@su-dominio.es>`. En los correos anteriores a la versión 3.12 termina en `@basic.invalid`.

### Configurar la cuenta remitente

1. Abra **Correo › Ajustes**. El apartado **Cuenta remitente** es el primero.
2. En **Identidad de la cuenta**, rellene **Nombre de la cuenta** y **Nombre del remitente**. Este último es el que verán los destinatarios.
3. En **Correo saliente (SMTP)**, introduzca los datos de su proveedor de correo: **Servidor**, **Puerto**, **Seguridad de conexión** (TLS, STARTTLS o NONE), **Nombre de usuario** y **Nueva contraseña**.
4. Pulse **Guardar** al final de cada apartado que haya modificado.
5. En **Verificación SMTP**, pulse **Verificar y activar SMTP**. Si todo va bien, verá «La verificación SMTP se completó y esta cuenta ya está seleccionada».
6. En **Enviar un correo de prueba**, elija una dirección en **Correo del destinatario** y pulse **Enviar prueba**.

Puede enviar pruebas a los destinatarios internos que figuran en los datos del propietario del sitio web (véase [Ajustes](website.md)). Si la lista está vacía, añada allí una dirección. En futuras modificaciones, deje en blanco **Nueva contraseña** para conservar la guardada.

### Guardar una copia en la carpeta de enviados

1. Abra **Correo › Ajustes** y vaya al apartado **Correo entrante**. Rellene **Correo entrante (IMAP)** como hizo con el correo saliente. Elija TLS en **Seguridad de conexión** y 993 en **Puerto**; STARTTLS no es compatible para leer el correo, como indica el texto debajo de **Seguridad de conexión**. Luego pulse **Guardar**.
2. En **Verificar IMAP y carpetas**, pulse **Verificar IMAP**. Después aparecen las carpetas del buzón. Eso aún no demuestra que las copias se guarden: el servicio en segundo plano debe usar el mismo PHP. Si una copia no se guarda, la **Bandeja de salida** indica el motivo.
3. En **Copia de los mensajes enviados**, elija **Guardar por IMAP** y seleccione la carpeta en **Carpeta Enviados (IMAP)**.
4. Pulse **Guardar**.

Si su proveedor ya guarda las copias, elija **Copia a cargo del proveedor**. Con **Sin copia automática** no se guarda ninguna copia.

### Interrumpir temporalmente los envíos

1. Abra **Correo › Ajustes**. En **Política de envío y respuesta**, marque **Pausar envío** y pulse **Guardar**.
2. Para reanudarlos, quite la marca y vuelva a guardar.

Durante la pausa, los mensajes pendientes permanecen en la cola.

### Limitar los correos que salen cada hora

1. Abra **Correo › Ajustes** y vaya al apartado **Límite de envío**.
2. Introduzca un número entero en **Correos enviados por hora** y pulse **Guardar**.

Cuentan todos los correos del sitio, también los boletines. Al llegar a ese número, los demás esperan en la **Bandeja de salida** y salen más tarde. Su proveedor de correo también tiene un límite, así que elija un número menor.

### Revisar el dominio y las direcciones bloqueadas

1. Abra **Correo › Entrega**.
2. En **Dominio de envío**, consulte el estado de SPF, DKIM, DMARC y MX. Puede ser **Encontrado**, **Falta**, **Requiere atención** o **No comprobado**. Si su proveedor ha hecho cambios, pulse **Comprobar de nuevo**.
3. En **Direcciones bloqueadas**, seleccione una dirección y pulse **Levantar bloqueo** si desea que vuelva a recibir correos.

Una dirección queda bloqueada cuando dos correos distintos enviados a ella se devuelven en un plazo de 7 días. El siguiente correo falla porque la dirección está en la lista de exclusión. La lista solo muestra una dirección mientras alguien la use en el sitio (cuenta, registro pendiente, cliente, suscriptor) o mientras la **Bandeja de salida** conserve algún correo dirigido a ella. Si no, la entrada dice **Dirección eliminada** y el bloqueo continúa. Ocurre de inmediato cuando la persona cambia de dirección o se elimina permanentemente. No hay nada que limpiar: tras **Levantar bloqueo**, la dirección puede volver a recibir correo.

Si se devuelven muchos boletines, se suspende su envío y aparece un recuadro con **Reanudar el envío del boletín**. Con una lista antigua puede bastar un solo boletín. Depure la lista antes de reanudar; consulte [Boletín](newsletter.md). Los correos de contacto y del sistema siguen saliendo.

### Qué hacer si el servidor de correo no responde

Su sitio web espera unos segundos al buzón indicado en **Correo entrante (IMAP)** y luego sigue trabajando. Los correos se envían igualmente, porque el envío usa el servidor indicado en **Correo saliente (SMTP)**. Los nuevos intentos se hacen sin su ayuda:

- Las respuestas y los correos devueltos se recogen en un minuto, más o menos, cuando el servidor vuelve a responder.
- La copia para la carpeta de enviados espera. En la página del correo, **Entrega** muestra **Copia en espera** y el motivo. El siguiente intento llega al cabo de un minuto y los demás, tras pausas cada vez más largas, de seis horas como máximo. Pasados tres días, el correo muestra **Copia no guardada**.

1. Elija **Verificar IMAP**. Si el mensaje dice que el servidor de correo no responde, revise **Servidor**, **Puerto** y **Seguridad de conexión**.
2. Si los datos son correctos, pregunte a su proveedor de correo si hay una avería.
3. Cuando el servidor responda, abra cada correo con **Copia no guardada** y elija **Guardar la copia de nuevo**.

El mensaje también puede decir que el sitio no puede abrir ningún buzón en este servidor porque falta una función de PHP. En ese caso sus datos de acceso no son la causa y los correos se siguen enviando. Abra **Detalles** en el mensaje, pida a su proveedor de alojamiento lo que figura allí y elija de nuevo **Verificar IMAP**.

## Estados y su significado

| Indicación | Significado |
|---|---|
| En espera | El mensaje está en la cola. |
| Enviando | Se está entregando al servidor de correo. |
| Enviado | El servidor lo ha aceptado. Esto no garantiza que haya llegado a la bandeja de entrada. |
| No enviado | Falló el envío. La página indica la causa. En producción, si falta el destinatario o el dominio está reservado, solo se detiene ese aviso. Corrija el destinatario en los datos del propietario del sitio web. |
| Sin confirmar | Se desconoce si salió el mensaje. |
| No entregable | El servidor del destinatario lo devolvió más tarde. La página dice «Este correo se ha devuelto como no entregable». |
| Rechazado | El servidor del destinatario lo rechazó por sus propias normas. |
| Retrasado | Sigue pendiente de entrega. Se volverá a intentar automáticamente. |
| En pausa | Se han suspendido los envíos o se ha alcanzado el límite. |
| Cancelado | Se detuvo antes de salir y ya no se enviará, por ejemplo un aviso en espera cuyo comentario se elimina permanentemente. |
| Modo de prueba | Esta instalación no entrega correos a los destinatarios. |
| Copia no guardada | El correo salió, pero no se pudo guardar en la carpeta de enviados. |

En los ajustes, cada conexión indica **Conexión verificada** o **Sin verificar** y **Contraseña guardada** o **No hay contraseña guardada**.

## Errores y cómo corregirlos

- Si cambia el servidor, puerto, usuario o contraseña, vuelva a pulsar **Verificar y activar SMTP**.
- Si la verificación y el envío de prueba aparecen en gris, guarde primero los cambios.
- Si aparece **Copia no guardada**, verifique IMAP y revise la carpeta. Abra el mensaje y pulse **Guardar la copia de nuevo**. El correo no se vuelve a enviar.
- Si otra persona ha modificado la cuenta mientras usted la editaba, pulse **Cargar versión más reciente**. Su borrador se conserva hasta que vuelva a cargar la página.

## Ajustes relacionados

En **Ajustes › Protección de formularios** se decide cuántos correos pueden esperar en la bandeja de salida. El pie público de cada correo y los destinatarios internos se toman de los datos del propietario del sitio web en [Ajustes](website.md). Encontrará **Firmas por idioma** en el apartado **Cuenta remitente**. Consulte [Contacto](contact.md) para configurar las respuestas a solicitudes de contacto y [Boletín](newsletter.md) para los envíos del boletín.

Volver al [índice del manual](README.md).
