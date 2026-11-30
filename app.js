/* Lógica de UI, Outbox y fallback online (sin async/await) */
var ENDPOINT = 'https://jsonplaceholder.typicode.com/posts';

function actualizarIndicadorRed() {
  var badge = document.getElementById('badge-red');
  if (navigator.onLine) {
    badge.textContent = 'En Línea';
    badge.className = 'badge online';
  } else {
    badge.textContent = 'Sin Conexión';
    badge.className = 'badge offline';
  }
}

function formatearFecha(timestamp) {
  return new Date(timestamp).toLocaleString('es-MX');
}

function renderizarColaOutbox() {
  var lista = document.getElementById('lista-outbox');

  return obtenerTodosLosRegistros()
    .then(function (registros) {
      lista.innerHTML = '';

      if (!registros.length) {
        lista.innerHTML = '<li class="vacio">No hay registros en la bandeja de salida.</li>';
        return;
      }

      registros
        .slice()
        .sort(function (a, b) {
          return (b.fechaCreacion || 0) - (a.fechaCreacion || 0);
        })
        .forEach(function (item) {
          var li = document.createElement('li');
          li.innerHTML =
            '<div class="titulo">' + (item.titulo || '(Sin título)') + '</div>' +
            '<div class="meta">' +
              '<span class="estado ' + item.estado + '">' + item.estado + '</span>' +
              '<span>' + formatearFecha(item.fechaCreacion || Date.now()) + '</span>' +
              '<span>ID: ' + item.id + '</span>' +
            '</div>';
          lista.appendChild(li);
        });
    })
    .catch(function (error) {
      console.error('[Outbox] Error al renderizar cola:', error);
    });
}

function registrarSyncSiEsPosible() {
  if (!('serviceWorker' in navigator) || !('SyncManager' in window)) {
    return Promise.resolve();
  }

  return navigator.serviceWorker.ready.then(function (registro) {
    console.log('[Outbox] Registrando etiqueta sync-reportes en el SW...');
    return registro.sync.register('sync-reportes');
  });
}

function procesarEnvioReporte(datosFormulario) {
  return fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(datosFormulario)
  })
    .then(function (respuesta) {
      if (!respuesta.ok) {
        throw new Error('Error HTTP del servidor');
      }
      return respuesta.json();
    })
    .then(function () {
      return guardarRegistro({
        titulo: datosFormulario.titulo,
        descripcion: datosFormulario.descripcion,
        estado: 'sincronizado',
        fechaCreacion: Date.now()
      });
    })
    .catch(function () {
      console.warn('[Outbox] Sin conexión. Encolando en IndexedDB...');
      return guardarRegistro({
        titulo: datosFormulario.titulo,
        descripcion: datosFormulario.descripcion,
        estado: 'pendiente',
        fechaCreacion: Date.now()
      }).then(function () {
        return registrarSyncSiEsPosible();
      });
    })
    .then(function () {
      return renderizarColaOutbox();
    });
}

/* Fallback para navegadores sin SyncManager (Safari/Firefox) */
function sincronizarPendientesFallback() {
  console.log('[Outbox] Conexión detectada. Buscando registros pendientes...');

  return obtenerTodosLosRegistros()
    .then(function (registros) {
      var pendientes = registros.filter(function (item) {
        return item.estado === 'pendiente';
      });

      if (pendientes.length === 0) {
        console.log('[Outbox] No hay transacciones pendientes por sincronizar.');
        return;
      }

      var promesasDeEnvio = pendientes.map(function (item) {
        return fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: item.titulo,
            body: item.descripcion
          })
        }).then(function (res) {
          if (!res.ok) {
            throw new Error('Falla al reintentar envío');
          }
          return actualizarEstadoRegistro(item.id, 'sincronizado');
        });
      });

      return Promise.all(promesasDeEnvio);
    })
    .then(function () {
      return renderizarColaOutbox();
    })
    .catch(function (error) {
      console.error('[Outbox] Error durante la sincronización masiva:', error);
    });
}

function purgarSincronizados() {
  return obtenerTodosLosRegistros()
    .then(function (registros) {
      var sincronizados = registros.filter(function (item) {
        return item.estado === 'sincronizado';
      });

      var eliminaciones = sincronizados.map(function (item) {
        return eliminarRegistro(item.id);
      });

      return Promise.all(eliminaciones);
    })
    .then(function () {
      return renderizarColaOutbox();
    })
    .catch(function (error) {
      console.error('[Outbox] Error al purgar sincronizados:', error);
    });
}

function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return;
  }

  navigator.serviceWorker
    .register('./sw.js')
    .then(function (registro) {
      console.log('[SW] Registrado con scope:', registro.scope);
    })
    .catch(function (error) {
      console.error('[SW] Error de registro:', error);
    });

  navigator.serviceWorker.addEventListener('message', function (event) {
    if (event.data && event.data.tipo === 'OUTBOX_SINCRONIZADO') {
      console.log('[UI] Confirmación recibida del Service Worker. Actualizando bandeja...');
      renderizarColaOutbox();
    }
  });
}

document.getElementById('form-incidencia').addEventListener('submit', function (e) {
  e.preventDefault();

  var titulo = document.getElementById('titulo').value.trim();
  var descripcion = document.getElementById('descripcion').value.trim();

  if (!titulo || !descripcion) {
    return;
  }

  procesarEnvioReporte({ titulo: titulo, descripcion: descripcion }).then(function () {
    document.getElementById('form-incidencia').reset();
  });
});

document.getElementById('btn-purgar').addEventListener('click', function () {
  purgarSincronizados();
});

window.addEventListener('online', function () {
  actualizarIndicadorRed();
  // Solo sincronizar desde UI si no hay Background Sync
  if (!('SyncManager' in window)) {
    console.log('[Outbox] Navegador sin SyncManager. Ejecutando fallback por evento online...');
    sincronizarPendientesFallback();
  }
});

window.addEventListener('offline', actualizarIndicadorRed);

actualizarIndicadorRed();
renderizarColaOutbox();
registrarServiceWorker();
