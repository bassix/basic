# Boletín

Quienes se suscriben con el formulario de la página de contacto reciben las campañas por correo electrónico. Antes deben confirmar su dirección. Solo se envían campañas a suscriptores confirmados. En la barra lateral, **Boletín** reúne **Suscriptores**, **Listas**, **Segmentos**, **Campañas** y **Ajustes**.

Con el perfil Redacción puede preparar campañas, ver cómo quedarán y enviar pruebas. Todo lo demás corresponde a la administración, como indican los títulos.

Tras la restauración, las campañas quedan en pausa hasta que el responsable del sitio aporte la lista de bajas o autorice expresamente el envío.

## Tareas

### Buscar a un suscriptor (administración)

1. Abra **Boletín › Suscriptores**.
2. Escriba el correo en **Buscar por dirección** o filtre por **Estado**, **Idioma**, **Lista**, **Inscrito desde** e **Inscrito hasta**.
3. Abra la fila para consultar los **Detalles**, las **Listas** a las que pertenece la persona y su **Historial de consentimiento**.

Encima de la lista verá las cifras de suscriptores y las **Inscripciones en esta hora**. Si se alcanza el límite de altas por hora, se rechazan nuevas solicitudes hasta que termine esa hora. El aviso indica hasta cuándo.

### Dar de alta a una persona a mano (administración)

Antes hace falta: la cuenta remitente muestra **Conexión verificada** ([paso 4 del Inicio rápido](quick-start.md#paso-4-configurar-el-envío-de-correos)). El correo de confirmación se envía a través de ella.

1. En **Boletín › Suscriptores**, pulse **Añadir suscriptor**.
2. Rellene **Dirección de correo electrónico** y elija el **Idioma** del correo de confirmación y del boletín.
3. Marque las **Listas** a las que desea añadir a la persona.
4. Pulse **Añadir suscriptor**.

La persona recibirá un correo de confirmación. Solo después de confirmar empezará a recibir el boletín. Se rechazan las direcciones ya suscritas, las borradas a petición del titular y las que devuelven correos repetidamente.

### Importar suscriptores desde un archivo (administración)

1. En **Boletín › Suscriptores**, pulse **Importar**.
2. Elija un archivo CSV o arrástrelo al campo. La columna `email` es obligatoria. Las columnas `name`, `locale`, `list`, `consented_at`, `source` y `evidence` son opcionales.
3. En **Importar como**, elija **Pendiente: enviar el correo de confirmación**. Use **Confirmado: tengo una prueba del consentimiento** solo si puede acreditar el consentimiento. Describa la prueba en el campo que aparecerá.
4. Pulse **Importar**.

El resumen indica **Filas leídas**, **Suscriptores creados**, **Correos de confirmación en cola** y **Filas omitidas**. Verá el motivo de cada omisión. El archivo admite hasta 50 000 filas y 5 MB.

Si al añadir o importar suscriptores aparece un tiempo de espera, espere antes de volver a intentarlo. Si envía el formulario con una dirección de correo no válida o sin la prueba de consentimiento requerida, el error del campo sustituye al tiempo de espera.

### Exportar suscriptores (administración)

1. En **Boletín › Suscriptores**, aplique los filtros que necesite. En el móvil, abra primero **Filtros**.
2. Pulse **Exportar CSV**.

Para entregar a una sola persona una copia de sus datos, abra su ficha y pulse **Descargar datos personales**. Los demás lugares donde puede figurar la persona están en [Datos personales: acceso y supresión](personal-data.md).

### Cambiar las listas de un suscriptor (administración)

Abra su ficha, marque o desmarque las listas y pulse **Guardar las listas**.

Para hacerlo con varias personas a la vez:

1. Marque las filas o pulse **Seleccionar todos en esta página**. Si hay más personas que cumplen el filtro, también puede seleccionarlas todas.
2. Pulse **Añadir a una lista …** o **Quitar de una lista …** y elija la lista.
3. Para añadir personas, marque la casilla que confirma que cuenta con su consentimiento. Termine con **Añadir a la lista** o **Quitar de la lista**, según corresponda.

### Crear listas y segmentos (administración)

Las listas permiten agrupar suscriptores, por ejemplo por temas. Las públicas aparecen en el formulario de suscripción y en los ajustes personales del boletín. En las privadas, usted se encarga de añadir a los suscriptores.

1. Abra **Boletín › Listas** y pulse **Nueva lista**.
2. Escriba una **Clave** con letras minúsculas, cifras y guiones. Servirá para importar y exportar. En **Nombre por idioma**, indique al menos un nombre.
3. Si la lista es pública, marque **Ofrecer esta lista en el formulario de suscripción y en los ajustes del boletín del suscriptor**.
4. Pulse **Guardar lista**.

Un segmento es un filtro guardado que selecciona suscriptores confirmados por lista, idioma, origen y fechas de alta. Abra **Boletín › Segmentos**, pulse **Nuevo segmento**, defina el filtro y pulse **Guardar segmento**.

### Redactar una campaña

1. Abra **Boletín › Campañas** y pulse **Nueva campaña**.
2. Escriba el **Nombre de la campaña**. Solo lo verá su equipo.
3. En **Idiomas**, elija un idioma y rellene **Asunto**, **Texto de vista previa en la bandeja de entrada** (opcional) y **Mensaje**. Es obligatorio escribir el texto en el idioma predeterminado. Esa versión se usará cuando falte otra.
4. Pulse **Guardar**. En **Vista previa** puede comprobar cómo quedará el correo en un móvil o un ordenador, en modo claro u oscuro y con o sin nombre.

La ayuda bajo **Mensaje** explica cómo dar formato al texto. Use `{{name}}` para insertar el nombre guardado o `{{name|estimado lector}}` para indicar qué poner si falta el nombre. Añada imágenes con **Insertar imagen**. Solo se admiten imágenes de la biblioteca que ya estén publicadas (véase [Medios](media.md)).

### Enviar una prueba

1. Guarde la campaña.
2. Pulse **Enviar prueba**, marque hasta cinco direcciones internas y vuelva a pulsar **Enviar prueba**.

Las pruebas solo llegan a los destinatarios internos de los datos del propietario del sitio web, nunca a los suscriptores. Si no hay ninguno, el cuadro de diálogo lo indica. La administración encuentra allí **Abrir Propietario del sitio web**. Con el perfil Redacción, pida a la administración que añada una dirección. Antes de enviar la campaña debe probar el texto guardado.

### Enviar o programar una campaña (administración)

Antes hace falta: al menos un suscriptor tiene el estado **Confirmado**. La cuenta remitente muestra **Conexión verificada** ([paso 4 del Inicio rápido](quick-start.md#paso-4-configurar-el-envío-de-correos)), y en **Destinatarios internos** hay una dirección para la prueba ([paso 3](quick-start.md#paso-3-introducir-el-nombre-y-el-propietario-del-sitio-web)).

1. En **Destinatarios**, marque las listas de destino. Deje todas sin marcar para llegar a todos los suscriptores confirmados. Si lo desea, puede **Acotar con un segmento**. Guarde los cambios.
2. Pulse **Enviar o programar**.
3. En **Cuándo**, elija **Ahora** o **Más tarde**. Si aplaza el envío, indique la fecha y la hora según la zona horaria del sitio.
4. Compruebe el número de destinatarios y la duración prevista y confirme con **Enviar a … suscriptores**.

Al programar el envío queda fijado el texto que se enviará. Quienes se den de baja antes de que salga su correo no lo recibirán.

### Pausar, reanudar o cancelar el envío (administración)

Durante el envío puede pulsar **Pausar**. Con **Reanudar**, el envío continúa donde se interrumpió sin que nadie reciba el mensaje dos veces. **Cancelar campaña** detiene todos los envíos pendientes. Los correos que ya han salido no se pueden retirar.

### Revisar los envíos fallidos (administración)

En una campaña enviada o en curso, pulse **Ver destinatarios** o **Mostrar los fallidos**. Desde allí puede elegir **Reintentar los mensajes fallidos de esta campaña**.

## Estados y su significado

Estados de los suscriptores:

- **Pendiente** indica que falta confirmar la suscripción. La persona aún no recibe campañas.
- **Confirmado** indica que recibe campañas.
- **Dado de baja** indica que dejó el boletín. Solo esa persona puede volver a suscribirse en el sitio.
- **No entregable** indica un fallo de entrega definitivo.
- **Bloqueado** indica que usted ha bloqueado la dirección. No volverá a recibir el boletín aunque se suscriba otra vez.
- **Papelera** indica que la persona está en la papelera. No se le envían correos del boletín y el enlace de confirmación deja de funcionar.

Estados de las campañas:

- **Borrador** indica que se está preparando. Si guarda una campaña programada, vuelve a ser un borrador.
- **Programada** espera la hora de envío.
- **Enviando** indica que están saliendo los correos.
- **En pausa** indica una interrupción temporal. La nota de la campaña explica la causa, por ejemplo una pausa en **Correo › Ajustes** o demasiados correos devueltos.
- **Enviada** y **Cancelada** indican que la campaña ha terminado. Ya no puede modificarla, pero sí usar **Duplicar**.
- **Enviada parcialmente** indica que fallaron algunos envíos.

«Enviado» significa que el servidor de correo ha aceptado el mensaje. Eso no garantiza que haya llegado a la bandeja de entrada.

## Errores y cómo corregirlos

- Si envió un suscriptor a la papelera por error, abra **Papelera**, seleccione a la persona y pulse **Restaurar**. Recuperará su estado anterior.
- Para borrar definitivamente a una persona, envíela primero a la papelera y allí pulse **Eliminar permanentemente**. Solo se conserva una huella cifrada de la dirección para evitar que una importación vuelva a darla de alta por error. La operación es irreversible. Los demás lugares están en [Datos personales: acceso y supresión](personal-data.md).
- Al guardar cambios en una campaña programada se anula la programación. Envíe otra prueba y prográmela de nuevo.
- Si eligió listas equivocadas, pause o cancele la campaña de inmediato. No podrá retirar los correos ya enviados.
- Al borrar una lista, sus integrantes siguen suscritos al boletín, pero la pertenencia a la lista se pierde sin posibilidad de recuperación. No puede borrar una lista que se utilice en una campaña en borrador, programada o en curso.

## Ajustes relacionados

Solo la administración ve los ajustes. En **Boletín › Ajustes** puede comprobar si el sitio está listo para enviar boletines y si muestra el formulario de suscripción. El formulario se oculta si el módulo está desactivado, falta una cuenta remitente lista para enviar, el envío está en pausa, hay un bloqueo de seguridad por rebotes o no hay ninguna lista pública.

El envío depende de que la cuenta remitente esté verificada y del estado de entrega en [Correo](email.md). Las direcciones internas de prueba figuran en los datos del propietario del sitio web en [Ajustes](website.md). Solo la administración puede cambiar ambas cosas. También puede activar o desactivar el boletín en **Módulos**. Al desactivarlo se conservan todos los datos.

Volver al [índice del manual](README.md).
