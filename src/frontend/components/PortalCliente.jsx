import React, { useState, useEffect } from 'react';
import { API_URL } from '../App';
import { formatRut } from '../utils/rut';
import { resolveImageUrl } from '../utils/imageHelper';

export default function PortalCliente({ session, onBackToHome, onGoToTienda, initialModoVista }) {
  // Pestaña principal: 'agendar' o 'mis_citas'
  const [modoVista, setModoVista] = useState(initialModoVista || 'agendar');

  useEffect(() => {
    if (initialModoVista) setModoVista(initialModoVista);
  }, [initialModoVista]);

  // Citas State
  const [step, setStep] = useState(1);
  const [selectedServicios, setSelectedServicios] = useState([]);
  const [selectedBarbero, setSelectedBarbero] = useState(null);
  const [selectedFecha, setSelectedFecha] = useState(null);
  const [selectedHora, setSelectedHora] = useState(null);
  
  // Cliente State (Solo Nombre y Apellido + WhatsApp, SIN RUT)
  const [nombreCliente, setNombreCliente] = useState(session?.usuario?.nombre || '');
  const [telefonoCliente, setTelefonoCliente] = useState(session?.usuario?.telefono || '');
  const [clienteEncontrado, setClienteEncontrado] = useState(null);
  const [sugerencias, setSugerencias] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [isConfirmed, setIsConfirmed] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Estados para "Mis Citas Agendadas" (búsqueda por Nombre o WhatsApp)
  const [busquedaConsulta, setBusquedaConsulta] = useState(session?.usuario?.nombre || session?.usuario?.telefono || '');
  const [misCitas, setMisCitas] = useState([]);
  const [loadingMisCitas, setLoadingMisCitas] = useState(false);
  const [mensajeCancelacion, setMensajeCancelacion] = useState(null);

  const [servicios, setServicios] = useState([]);
  const [barberos, setBarberos] = useState([]);
  const [horariosOcupados, setHorariosOcupados] = useState([]);
  const [metaCortesPremio, setMetaCortesPremio] = useState(3);

  // Generar próximos días disponibles a partir de MAÑANA usando fecha oficial del servidor (evita relojes locales desfasados como 1993)
  const buildDiasDesdeBase = (baseYmd) => {
    const nombresDias = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const nombresMeses = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [baseY, baseM, baseD] = (baseYmd || '').split('-').map(Number);
    const baseValida = baseY >= 2024 && baseM >= 1 && baseM <= 12 && baseD >= 1 && baseD <= 31;
    const now = new Date();
    const y0 = baseValida ? baseY : now.getFullYear();
    const m0 = baseValida ? (baseM - 1) : now.getMonth();
    const d0 = baseValida ? baseD : now.getDate();

    const lista = [];
    for (let i = 1; i <= 10; i++) {
      const d = new Date(y0, m0, d0 + i, 12, 0, 0);
      const diaSemana = nombresDias[d.getDay()];
      const diaNum = d.getDate();
      const mes = nombresMeses[d.getMonth()];
      const fechaStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(diaNum).padStart(2, '0')}`;
      const label = i === 1 ? `Mañana (${diaSemana} ${diaNum})` : `${diaSemana} ${diaNum} ${mes}`;
      lista.push({ label, fecha: fechaStr });
    }
    return lista;
  };

  const getLocalYMD = (dt = new Date()) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  const [hoyServidor, setHoyServidor] = useState(() => getLocalYMD(new Date()));
  const [diasDisponibles, setDiasDisponibles] = useState([]);

  useEffect(() => {
    fetch(`${API_URL}/api.php?action=get_servicios`).then(r => r.json()).then(data => setServicios(data || []));
    fetch(`${API_URL}/api.php?action=get_barberos`).then(r => r.json()).then(data => setBarberos(data || []));
    fetch(`${API_URL}/api.php?action=get_crm_config`).then(r => r.json()).then(data => {
      if (data?.meta_cortes_premio) setMetaCortesPremio(Number(data.meta_cortes_premio));
    }).catch(() => {});

    // Fallback local inicial si el dispositivo tiene fecha válida (>= 2024)
    const now = new Date();
    if (now.getFullYear() >= 2024) {
      const localLista = buildDiasDesdeBase(getLocalYMD(now));
      setDiasDisponibles(localLista);
      if (localLista.length > 0) setSelectedFecha(localLista[0].fecha);
    }

    // Obtener fecha oficial de Chile desde el servidor (evita problemas si el celular/PC del cliente tiene fecha 1993 o desfasada)
    fetch(`${API_URL}/api.php?action=get_fecha_servidor`)
      .then(r => r.json())
      .then(srv => {
        if (srv && srv.fecha_hoy) {
          setHoyServidor(srv.fecha_hoy);
          const srvLista = Array.isArray(srv.dias_disponibles) && srv.dias_disponibles.length > 0
            ? srv.dias_disponibles
            : buildDiasDesdeBase(srv.fecha_hoy);
          setDiasDisponibles(srvLista);
          if (srvLista.length > 0) {
            setSelectedFecha(prev => (prev && srvLista.some(x => x.fecha === prev)) ? prev : srvLista[0].fecha);
          }
        }
      })
      .catch(() => {
        if (now.getFullYear() < 2024) {
          const fallbackLista = buildDiasDesdeBase(getLocalYMD(now));
          setDiasDisponibles(fallbackLista);
          if (fallbackLista.length > 0) setSelectedFecha(fallbackLista[0].fecha);
        }
      });
  }, []);

  // Consultar horarios ocupados en tiempo real
  useEffect(() => {
    if (selectedBarbero && selectedFecha) {
      fetch(`${API_URL}/api.php?action=get_horarios_ocupados&trabajador_id=${selectedBarbero}&fecha=${selectedFecha}`)
        .then(r => r.json())
        .then(data => setHorariosOcupados(Array.isArray(data) ? data : []))
        .catch(() => setHorariosOcupados([]));
    }
  }, [selectedBarbero, selectedFecha]);

  // Si el usuario ya está en sesión o cambia a Mis Citas, cargar sus citas por Nombre o WhatsApp
  const fetchMisCitasCliente = async (qABuscar) => {
    const qFinal = (qABuscar !== undefined ? qABuscar : (busquedaConsulta || nombreCliente || telefonoCliente || session?.usuario?.nombre || '')).trim();
    if (!qFinal && !session?.usuario?.id) return;
    setLoadingMisCitas(true);
    setMensajeCancelacion(null);
    try {
      const resp = await fetch(`${API_URL}/api.php?action=get_citas_cliente&q=${encodeURIComponent(qFinal || '')}&cliente_id=${session?.usuario?.id || ''}`);
      const data = await resp.json();
      setMisCitas(Array.isArray(data) ? data : []);
    } catch (e) {
      setMisCitas([]);
    } finally {
      setLoadingMisCitas(false);
    }
  };

  useEffect(() => {
    if (modoVista === 'mis_citas' && (busquedaConsulta || nombreCliente || telefonoCliente || session?.usuario?.id)) {
      fetchMisCitasCliente();
    }
  }, [modoVista]);

  // Manejar cambio y búsqueda de Nombre y Apellido en tiempo real (SIN pedir ni mostrar RUT)
  const handleNombreChange = async (e) => {
    const rawVal = e.target.value;
    setNombreCliente(rawVal);
    setBusquedaConsulta(rawVal);

    const qTrim = rawVal.trim();
    if (qTrim.length >= 2) {
      setBuscandoCliente(true);
      try {
        const resp = await fetch(`${API_URL}/api.php?action=search_clientes&q=${encodeURIComponent(qTrim)}`);
        const data = await resp.json();
        if (Array.isArray(data) && data.length > 0) {
          setSugerencias(data);
          setShowDropdown(true);
          const exact = data.find(c => (c.nombre || '').trim().toLowerCase() === qTrim.toLowerCase());
          if (exact) {
            setClienteEncontrado(exact);
            if (exact.telefono && !telefonoCliente) {
              setTelefonoCliente(exact.telefono);
            }
          } else {
            setClienteEncontrado(null);
          }
        } else {
          setSugerencias([]);
          setShowDropdown(false);
          setClienteEncontrado(false);
        }
      } catch (err) {
        setSugerencias([]);
      } finally {
        setBuscandoCliente(false);
      }
    } else {
      setSugerencias([]);
      setShowDropdown(false);
      setClienteEncontrado(null);
    }
  };

  const seleccionarSugerencia = (cli) => {
    setNombreCliente(cli.nombre);
    setBusquedaConsulta(cli.nombre);
    if (cli.telefono) setTelefonoCliente(cli.telefono);
    setClienteEncontrado(cli);
    setSugerencias([]);
    setShowDropdown(false);
  };

  const totalServicios = servicios
    .filter(s => selectedServicios.includes(s.id))
    .reduce((sum, s) => sum + Number(s.precio), 0);

  const resetFormulario = () => {
    setStep(1);
    setSelectedServicios([]);
    setSelectedBarbero(null);
    setSelectedHora(null);
    setNombreCliente('');
    setTelefonoCliente('');
    setClienteEncontrado(null);
    setSugerencias([]);
    setShowDropdown(false);
    setIsConfirmed(null);
  };

  // PUNTO 3: Cancelar hora desde el punto de vista del cliente
  const handleCancelarCita = async (citaId) => {
    const confirmar = window.confirm("¿Estás seguro de que deseas cancelar esta hora? El horario quedará liberado inmediatamente para otros clientes.");
    if (!confirmar) return;

    try {
      const resp = await fetch(`${API_URL}/api.php?action=cancelar_cita_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cita_id: citaId,
          cliente_id: session?.usuario?.id || clienteEncontrado?.id || null
        })
      });
      const data = await resp.json();
      if (data.status === 'success') {
        setMensajeCancelacion('✅ Tu hora ha sido cancelada exitosamente y el horario quedó liberado.');
        if (isConfirmed && isConfirmed.citaId === citaId) {
          setIsConfirmed(null);
        }
        fetchMisCitasCliente();
      } else {
        alert(data.error || 'No se pudo cancelar la cita.');
      }
    } catch (e) {
      alert('Error de conexión al cancelar la cita.');
    }
  };

  const handleConfirm = async () => {
    if (!nombreCliente || nombreCliente.trim().length < 2) {
      alert('Por favor, ingresa tu Nombre y Apellido para confirmar tu cita.');
      return;
    }

    if (!telefonoCliente || telefonoCliente.trim().length < 6) {
      alert('Por favor, ingresa tu número de WhatsApp para tu cita.');
      return;
    }

    if (!selectedHora) {
      alert('Por favor, selecciona una hora para tu cita.');
      return;
    }

    const [horaH, horaM] = (selectedHora || '').split(':').map(Number);
    if (isNaN(horaH) || horaH < 10 || horaH > 19 || (horaH === 19 && horaM > 0)) {
      alert('El horario de atención es exclusivamente de 10:00 a 19:00 hrs. Por favor selecciona una hora válida.');
      return;
    }

    // PUNTO 2: Doble chequeo en frontend para evitar reservas del mismo día (usando fecha de servidor/local sin desfase UTC)
    const hoyStr = hoyServidor || getLocalYMD(new Date());
    if (!selectedFecha || selectedFecha <= hoyStr) {
      alert('Por políticas de La Romana, no se pueden agendar citas para el mismo día vía online. Por favor agenda a partir de mañana o acércate a la barbería para atención por orden de llegada.');
      return;
    }

    setIsSubmitting(true);
    try {
      const resp = await fetch(`${API_URL}/api.php?action=agendar_cita`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_id: session?.usuario?.id || clienteEncontrado?.id || null,
          nombre: nombreCliente.trim(),
          telefono: telefonoCliente.trim(),
          trabajador_id: selectedBarbero,
          fecha: selectedFecha,
          hora: selectedHora,
          servicios: selectedServicios
        })
      });
      const data = await resp.json();
      if (data.status === 'success') {
        const barberoObj = barberos.find(b => b.id === selectedBarbero);
        setIsConfirmed({
          citaId: data.cita_id,
          barbero: barberoObj?.nombre || 'Barbero',
          fecha: selectedFecha,
          hora: selectedHora,
          total: totalServicios,
          cliente: nombreCliente.trim(),
          telefono: telefonoCliente.trim()
        });
        setBusquedaConsulta(nombreCliente.trim());

        // Limpiar el formulario
        setStep(1);
        setSelectedServicios([]);
        setSelectedBarbero(null);
        setSelectedHora(null);
        setSugerencias([]);
        setShowDropdown(false);
      } else {
        alert(data.error || 'Error agendando cita');
      }
    } catch (e) {
      alert('Error de conexión agendando la cita.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // --- VISTA DE COMPROBANTE DE CITA ---
  if (isConfirmed) {
    return (
      <div style={{ padding: '20px 10px', textAlign: 'center' }}>
        <div className="card" style={{ maxWidth: '440px', margin: '0 auto', border: '2px solid var(--green-emerald-light)', boxShadow: '0 10px 30px rgba(0,0,0,0.6)' }}>
          <div style={{ fontSize: '3.5rem', marginBottom: '8px' }}>✂️</div>
          <h2 style={{ color: 'var(--green-emerald-light)', marginBottom: '5px' }}>¡Cita Confirmada!</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '18px' }}>
            Indica tu nombre en recepción al llegar a la barbería.
          </p>

          <div style={{ background: 'rgba(255,255,255,0.05)', padding: '16px', borderRadius: '10px', textAlign: 'left', marginBottom: '18px', fontSize: '0.9rem', lineHeight: '1.7' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '6px', marginBottom: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>N° Cita:</span>
              <strong style={{ color: 'var(--gold-jewel)', fontSize: '1.1rem' }}>#CTA-{String(isConfirmed.citaId).padStart(4, '0')}</strong>
            </div>
            <div><strong>Cliente:</strong> {isConfirmed.cliente}</div>
            {isConfirmed.telefono && <div><strong>WhatsApp:</strong> {isConfirmed.telefono}</div>}
            <div><strong>Barbero:</strong> {isConfirmed.barbero}</div>
            <div><strong>Fecha:</strong> {isConfirmed.fecha} a las {isConfirmed.hora} hrs</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.1)', fontSize: '1.05rem' }}>
              <strong>Total a pagar:</strong>
              <strong style={{ color: 'var(--gold-jewel)' }}>${isConfirmed.total.toLocaleString('es-CL')}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
            {/* PUNTO 3: Opción de cancelar directamente desde el comprobante */}
            <button 
              type="button"
              onClick={() => handleCancelarCita(isConfirmed.citaId)}
              style={{
                background: 'rgba(231, 76, 60, 0.15)',
                color: '#e74c3c',
                border: '1px solid #e74c3c',
                padding: '8px 16px',
                borderRadius: '8px',
                fontSize: '0.82rem',
                fontWeight: 'bold',
                cursor: 'pointer',
                width: '100%',
                maxWidth: '260px'
              }}
            >
              🗑️ Cancelar esta hora si te equivocaste
            </button>

            <button 
              className="btn-img-action" 
              style={{ width: '100%', maxWidth: '240px' }}
              onClick={resetFormulario}
            >
              <img src="/botones/boton_agendar_hora.png" alt="Agendar otra cita" style={{ height: '48px', objectFit: 'contain' }} />
            </button>

            {onGoToTienda && (
              <button 
                onClick={() => { resetFormulario(); onGoToTienda(); }} 
                className="btn-img-action" 
                style={{ width: '100%', maxWidth: '240px' }}
              >
                <img src="/botones/ver_catalogo.png" alt="Ver Catálogo" style={{ height: '46px', objectFit: 'contain' }} />
              </button>
            )}

            {onBackToHome && (
              <button 
                className="btn-img-action" 
                style={{ width: '100%', maxWidth: '160px', marginTop: '5px' }}
                onClick={() => { resetFormulario(); onBackToHome(); }}
              >
                <img src="/botones/boton_volver.png" alt="Volver" style={{ height: '38px', objectFit: 'contain' }} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding: '10px 0', maxWidth: '540px', margin: '0 auto' }}>
      
      {/* Barra Superior con título y botón volver */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
        <h2 style={{ color: 'var(--gold-jewel)', margin: 0, fontSize: '1.3rem' }}>
          {modoVista === 'agendar' ? '✂️ Agendar tu Hora' : '📅 Mis Citas Agendadas'}
        </h2>
        {onBackToHome && (
          <button className="btn-img-action" onClick={onBackToHome} style={{ width: '90px' }}>
            <img src="/botones/boton_volver.png" alt="Volver" style={{ height: '34px', objectFit: 'contain' }} />
          </button>
        )}
      </div>

      {/* PESTAÑAS: Agendar Cita vs Mis Citas (Punto 3) */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        <button
          type="button"
          onClick={() => setModoVista('agendar')}
          style={{
            flex: 1,
            padding: '10px 8px',
            borderRadius: '10px',
            background: modoVista === 'agendar' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
            color: modoVista === 'agendar' ? '#000' : '#ccc',
            fontWeight: 'bold',
            border: modoVista === 'agendar' ? 'none' : '1px solid rgba(255,255,255,0.1)',
            cursor: 'pointer',
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            transition: 'all 0.2s'
          }}
        >
          <span>✂️</span> Agendar Cita
        </button>
        <button
          type="button"
          onClick={() => setModoVista('mis_citas')}
          style={{
            flex: 1,
            padding: '10px 8px',
            borderRadius: '10px',
            background: modoVista === 'mis_citas' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
            color: modoVista === 'mis_citas' ? '#000' : '#ccc',
            fontWeight: 'bold',
            border: modoVista === 'mis_citas' ? 'none' : '1px solid rgba(255,255,255,0.1)',
            cursor: 'pointer',
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            transition: 'all 0.2s'
          }}
        >
          <span>📅</span> Mis Citas / Cancelar
        </button>
      </div>

      {/* --- SECCIÓN MIS CITAS AGENDADAS (SIN RUT: BÚSQUEDA POR NOMBRE O WHATSAPP) --- */}
      {modoVista === 'mis_citas' && (
        <div className="card" style={{ border: '1px solid rgba(212,175,55,0.3)', padding: '18px', animation: 'fadeIn 0.25s ease' }}>
          <h3 style={{ color: 'var(--gold-jewel)', margin: '0 0 8px 0', fontSize: '1.05rem' }}>
            📋 Consulta y Cancela tus Citas
          </h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', marginBottom: '14px' }}>
            Ingresa tu Nombre y Apellido (o tu WhatsApp) para consultar tus horas reservadas y cancelarlas si no podrás asistir.
          </p>

          <form onSubmit={(e) => { e.preventDefault(); fetchMisCitasCliente(busquedaConsulta); }} style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
            <input 
              type="text" 
              className="input-field" 
              placeholder="Tu Nombre y Apellido o WhatsApp" 
              value={busquedaConsulta} 
              onChange={e => setBusquedaConsulta(e.target.value)} 
              style={{ margin: 0, flex: 1, fontWeight: 'bold' }} 
              required
            />
            <button 
              type="submit" 
              className="btn-primary" 
              disabled={loadingMisCitas} 
              style={{ padding: '0 18px', fontWeight: 'bold', fontSize: '0.85rem', whiteSpace: 'nowrap' }}
            >
              {loadingMisCitas ? 'Buscando...' : '🔍 Buscar'}
            </button>
          </form>

          {mensajeCancelacion && (
            <div style={{ background: 'rgba(39, 174, 96, 0.15)', border: '1px solid var(--green-emerald-light)', color: 'var(--green-emerald-light)', padding: '10px 14px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>
              {mensajeCancelacion}
            </div>
          )}

          {loadingMisCitas ? (
            <div style={{ textAlign: 'center', padding: '25px', color: '#aaa', fontSize: '0.9rem' }}>
              Buscando tus citas agendadas...
            </div>
          ) : misCitas.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '25px', color: '#888', background: 'rgba(255,255,255,0.02)', borderRadius: '10px' }}>
              <div style={{ fontSize: '2rem', marginBottom: '8px' }}>📅</div>
              <p style={{ margin: 0, fontSize: '0.9rem' }}>No tienes citas activas agendadas con ese nombre o WhatsApp.</p>
              <button 
                type="button" 
                className="btn-outline-gold" 
                onClick={() => setModoVista('agendar')} 
                style={{ marginTop: '12px', padding: '6px 16px', fontSize: '0.82rem' }}
              >
                ✂️ Agendar una cita ahora
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {misCitas.map(c => (
                <div 
                  key={c.id} 
                  style={{ 
                    background: 'rgba(255,255,255,0.03)', 
                    border: '1px solid rgba(255,255,255,0.1)', 
                    borderRadius: '12px', 
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img 
                        src={resolveImageUrl(c.barbero_foto, `https://i.pravatar.cc/100?u=${c.barbero_nombre}`)} 
                        alt={c.barbero_nombre} 
                        style={{ width: '45px', height: '45px', borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--gold-jewel)' }} 
                      />
                      <div>
                        <strong style={{ display: 'block', fontSize: '0.95rem', color: '#fff' }}>{c.barbero_nombre}</strong>
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{c.servicios_nombres}</span>
                      </div>
                    </div>
                    <span style={{ background: 'rgba(39, 174, 96, 0.2)', color: 'var(--green-emerald-light)', padding: '3px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                      {c.estado}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(0,0,0,0.3)', padding: '8px 12px', borderRadius: '8px', fontSize: '0.85rem' }}>
                    <div>
                      📅 <strong>{c.fecha}</strong> a las <strong>{c.hora} hrs</strong>
                    </div>
                    <strong style={{ color: 'var(--gold-jewel)' }}>
                      ${Number(c.total_estimado || 14000).toLocaleString('es-CL')}
                    </strong>
                  </div>

                  {/* Botón Eliminar / Cancelar Hora del Cliente */}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '4px' }}>
                    <button
                      type="button"
                      onClick={() => handleCancelarCita(c.id)}
                      style={{
                        background: 'rgba(231, 76, 60, 0.15)',
                        color: '#e74c3c',
                        border: '1px solid #e74c3c',
                        padding: '6px 14px',
                        borderRadius: '6px',
                        fontSize: '0.8rem',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                    >
                      🗑️ Cancelar / Eliminar Hora
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* --- SECCIÓN AGENDAR CITA --- */}
      {modoVista === 'agendar' && (
        <>
          {/* --- PASO 1: SERVICIOS --- */}
          <div className="card" style={{ marginBottom: '15px' }}>
            <h3 style={{ marginBottom: '12px', color: 'var(--gold-jewel)', fontSize: '1.05rem' }}>
              💈 1. Selecciona Servicio(s)
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '10px' }}>
              {servicios.map(servicio => {
                const isSelected = selectedServicios.includes(servicio.id);
                return (
                  <div 
                    key={servicio.id} 
                    style={{ 
                      background: isSelected ? 'var(--green-emerald-dark)' : 'var(--bg-charcoal)', 
                      border: isSelected ? '2px solid var(--green-emerald-light)' : '1px solid rgba(255,255,255,0.1)', 
                      padding: '12px 8px', 
                      borderRadius: '10px', 
                      cursor: 'pointer', 
                      textAlign: 'center', 
                      transition: 'all 0.15s ease',
                      transform: isSelected ? 'scale(1.02)' : 'scale(1)'
                    }} 
                    onClick={() => setSelectedServicios(prev => prev.includes(servicio.id) ? prev.filter(id => id !== servicio.id) : [...prev, servicio.id])}
                  >
                    <div style={{ fontWeight: isSelected ? 'bold' : '500', fontSize: '0.85rem', marginBottom: '4px' }}>{servicio.nombre}</div>
                    <div style={{ color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '0.95rem' }}>${Number(servicio.precio).toLocaleString('es-CL')}</div>
                  </div>
                );
              })}
            </div>
            {selectedServicios.length > 0 && step === 1 && (
              <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ fontSize: '0.9rem' }}><strong>Subtotal:</strong> <span style={{ color: 'var(--gold-jewel)' }}>${totalServicios.toLocaleString('es-CL')}</span></div>
                <button className="btn-primary" style={{ padding: '8px 18px', fontSize: '0.85rem' }} onClick={() => setStep(2)}>Siguiente ➔</button>
              </div>
            )}
          </div>

          {/* --- PASO 2: BARBERO (PUNTO 1: GRID DE 2 EN 2 HACIA ABAJO EN MÓVIL) --- */}
          {step >= 2 && (
            <div className="card" style={{ marginBottom: '15px' }}>
              <h3 style={{ marginBottom: '12px', color: 'var(--gold-jewel)', fontSize: '1.05rem' }}>👤 2. Elige tu Barbero</h3>
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: 'repeat(2, 1fr)', 
                gap: '12px' 
              }}>
                {barberos.map(barbero => {
                  const isSelected = selectedBarbero === barbero.id;
                  return (
                    <div 
                      key={barbero.id} 
                      style={{ 
                        textAlign: 'center', 
                        cursor: 'pointer', 
                        padding: '14px 10px',
                        borderRadius: '12px',
                        background: isSelected ? 'rgba(39, 174, 96, 0.18)' : 'rgba(255, 255, 255, 0.03)',
                        border: isSelected ? '2px solid var(--green-emerald-light)' : '1px solid rgba(255,255,255,0.1)',
                        boxShadow: isSelected ? '0 4px 15px rgba(39, 174, 96, 0.25)' : 'none',
                        transition: 'all 0.2s ease',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                        transform: isSelected ? 'scale(1.02)' : 'scale(1)'
                      }} 
                      onClick={() => { setSelectedBarbero(barbero.id); if (step === 2) setStep(3); }}
                    >
                      {isSelected && (
                        <span style={{ 
                          position: 'absolute', 
                          top: '6px', 
                          right: '8px', 
                          color: 'var(--green-emerald-light)', 
                          fontSize: '0.85rem',
                          fontWeight: 'bold' 
                        }}>✓</span>
                      )}
                      <img 
                        src={resolveImageUrl(barbero.foto_perfil, `https://i.pravatar.cc/100?u=${barbero.id}`)} 
                        alt={barbero.nombre} 
                        style={{ 
                          width: '72px', 
                          height: '72px', 
                          borderRadius: '50%', 
                          objectFit: 'cover', 
                          border: isSelected ? '3px solid var(--gold-jewel)' : '2px solid rgba(255,255,255,0.2)',
                          marginBottom: '8px'
                        }} 
                        onError={(e) => { e.target.src = `https://i.pravatar.cc/100?u=${barbero.id}`; }}
                      />
                      <p style={{ margin: 0, fontWeight: 'bold', fontSize: '0.9rem', color: isSelected ? 'var(--gold-jewel)' : '#fff' }}>
                        {barbero.nombre}
                      </p>
                      <span style={{ fontSize: '0.72rem', color: isSelected ? 'var(--green-emerald-light)' : '#888', marginTop: '3px' }}>
                        {isSelected ? 'Seleccionado' : 'Toca para elegir'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* --- PASO 3: FECHA Y HORA (PUNTO 2: BLOQUEO MISMO DÍA) --- */}
          {step >= 3 && (
            <div className="card" style={{ marginBottom: '15px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.05rem' }}>📅 3. Fecha y Hora Disponible</h3>
              </div>
              
              <div style={{ background: 'rgba(212,175,55,0.08)', border: '1px solid rgba(212,175,55,0.2)', borderRadius: '8px', padding: '8px 12px', marginBottom: '12px', fontSize: '0.78rem', color: '#ccc' }}>
                ℹ️ <strong>Citas con anticipación:</strong> Las reservas online se realizan a partir de mañana. Para atención de hoy, visítanos directamente en la barbería por orden de llegada.
              </div>

              <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Elige el día:</label>
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '8px', marginBottom: '15px' }}>
                {diasDisponibles.map(d => {
                  const isSelected = selectedFecha === d.fecha;
                  return (
                    <button
                      key={d.fecha}
                      type="button"
                      onClick={() => setSelectedFecha(d.fecha)}
                      style={{
                        background: isSelected ? 'var(--gold-jewel)' : 'var(--bg-charcoal)',
                        color: isSelected ? '#000' : '#fff',
                        fontWeight: isSelected ? 'bold' : 'normal',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: isSelected ? 'none' : '1px solid rgba(255,255,255,0.1)',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        fontSize: '0.8rem'
                      }}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>Elige la hora:</label>
                <span style={{ fontSize: '0.72rem', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>⏰ Horario: 10:00 a 19:00 hrs</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(70px, 1fr))', gap: '6px', marginBottom: '10px' }}>
                {['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'].map(time => {
                  const isOccupied = horariosOcupados.includes(time + ':00') || horariosOcupados.includes(time) || horariosOcupados.some(h => String(h).startsWith(time));
                  const isSelected = selectedHora === time;
                  return (
                    <button
                      key={time}
                      type="button"
                      disabled={isOccupied}
                      onClick={() => { setSelectedHora(time); if (step === 3) setStep(4); }}
                      style={{
                        background: isSelected ? 'var(--green-emerald-light)' : (isOccupied ? 'rgba(231, 76, 60, 0.1)' : 'var(--bg-charcoal)'),
                        color: isSelected ? '#000' : (isOccupied ? 'rgba(255,255,255,0.25)' : '#fff'),
                        fontWeight: isSelected ? 'bold' : 'normal',
                        padding: '8px 0',
                        borderRadius: '8px',
                        border: isSelected ? '2px solid var(--gold-jewel)' : (isOccupied ? '1px dashed rgba(231,76,60,0.3)' : '1px solid rgba(255,255,255,0.1)'),
                        cursor: isOccupied ? 'not-allowed' : 'pointer',
                        fontSize: '0.85rem'
                      }}
                    >
                      {time}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* --- PASO 4: NOMBRE Y WHATSAPP DEL CLIENTE (SIN RUT) --- */}
          {step >= 4 && (
            <div className="card" style={{ marginBottom: '15px', border: '1px solid var(--gold-jewel)' }}>
              <h3 style={{ marginBottom: '6px', color: 'var(--gold-jewel)', fontSize: '1.05rem' }}>👤 4. Tus Datos para Confirmar</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '14px' }}>
                Ingresa tu Nombre y Apellido y tu número de WhatsApp para reservar tu hora.
              </p>

              <div style={{ marginBottom: '14px', position: 'relative' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                  <label style={{ fontSize: '0.88rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>👤 Nombre y Apellido:</label>
                  {clienteEncontrado && clienteEncontrado.nombre && (
                    <span style={{ color: 'var(--green-emerald-light)', fontSize: '0.75rem', background: 'rgba(39, 174, 96, 0.2)', padding: '2px 8px', borderRadius: '12px', fontWeight: 'bold' }}>
                      ✨ Cliente Reconocido
                    </span>
                  )}
                </div>
                <input 
                  type="text" 
                  className="input-field" 
                  placeholder="Ej: Juan Pérez" 
                  value={nombreCliente} 
                  onChange={handleNombreChange}
                  onFocus={() => sugerencias.length > 0 && setShowDropdown(true)}
                  style={{ 
                    fontSize: '1.05rem', 
                    fontWeight: 'bold', 
                    marginBottom: '0',
                    border: clienteEncontrado ? '2px solid var(--green-emerald-light)' : undefined
                  }}
                  required 
                />
                {buscandoCliente && <span style={{ fontSize: '0.75rem', color: 'var(--gold-jewel)', display: 'block', marginTop: '4px' }}>🔍 Buscando tu nombre...</span>}

                {/* DROPDOWN DE SUGERENCIAS: SOLO MUESTRA NOMBRE Y APELLIDO */}
                {showDropdown && sugerencias.length > 0 && (
                  <div style={{
                    position: 'absolute',
                    top: '72px',
                    left: 0,
                    right: 0,
                    background: '#1c1c1c',
                    border: '2px solid var(--gold-jewel)',
                    borderRadius: '8px',
                    zIndex: 1500,
                    boxShadow: '0 12px 30px rgba(0,0,0,0.9)',
                    maxHeight: '220px',
                    overflowY: 'auto'
                  }}>
                    <div style={{ padding: '6px 12px', background: 'rgba(212,175,55,0.15)', fontSize: '0.75rem', color: 'var(--gold-jewel)', fontWeight: 'bold', borderBottom: '1px solid rgba(255,255,255,0.1)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>👇 Selecciona tu nombre si ya eres cliente:</span>
                      <span style={{ cursor: 'pointer', fontSize: '1rem' }} onClick={() => setShowDropdown(false)}>×</span>
                    </div>
                    {sugerencias.map(cli => (
                      <div
                        key={cli.id}
                        onClick={() => seleccionarSugerencia(cli)}
                        style={{
                          padding: '11px 14px',
                          cursor: 'pointer',
                          borderBottom: '1px solid rgba(255,255,255,0.06)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          transition: 'background 0.15s ease'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(39, 174, 96, 0.25)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                      >
                        <div style={{ fontWeight: 'bold', color: '#fff', fontSize: '0.96rem' }}>👤 {cli.nombre}</div>
                        {cli.cortes_acumulados > 0 && (
                          <span style={{ fontSize: '0.75rem', background: 'rgba(39, 174, 96, 0.2)', color: 'var(--green-emerald-light)', padding: '2px 8px', borderRadius: '8px', fontWeight: 'bold' }}>
                            ⭐ {cli.cortes_acumulados} cortes
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Campo WhatsApp Siempre Visible */}
                <div style={{ marginTop: '14px' }}>
                  <label style={{ display: 'block', fontSize: '0.88rem', marginBottom: '5px', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>
                    📱 WhatsApp / Teléfono:
                  </label>
                  <input 
                    type="tel" 
                    className="input-field" 
                    placeholder="Ej: +569 1234 5678" 
                    value={telefonoCliente} 
                    onChange={(e) => setTelefonoCliente(e.target.value)} 
                    style={{ marginBottom: '0', fontSize: '1rem', fontWeight: 'bold' }}
                    required
                  />
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    * Lo usamos para confirmarte la hora o avisarte cualquier novedad.
                  </div>
                </div>

                {clienteEncontrado && clienteEncontrado.cortes_acumulados > 0 && (
                  <div style={{ fontSize: '0.82rem', color: 'var(--green-emerald-light)', marginTop: '12px', background: 'rgba(46, 204, 113, 0.12)', padding: '8px 12px', borderRadius: '8px', border: '1px solid rgba(46, 204, 113, 0.3)' }}>
                    ⭐ Tienes <strong>{clienteEncontrado.cortes_acumulados}</strong> cortes acumulados en La Romana.
                    <span style={{ display: 'block', color: 'var(--gold-jewel)', fontSize: '0.76rem', marginTop: '2px' }}>
                      🎁 ¡Premio / Decant de regalo cada {metaCortesPremio} cortes! (Progreso: {clienteEncontrado.cortes_acumulados % metaCortesPremio}/{metaCortesPremio})
                    </span>
                  </div>
                )}
              </div>

              <div style={{ textAlign: 'center', marginTop: '15px' }}>
                <button 
                  className="btn-img-action" 
                  style={{ width: '100%', maxWidth: '280px', opacity: (!nombreCliente.trim() || !telefonoCliente.trim() || !selectedHora || isSubmitting) ? 0.5 : 1 }} 
                  disabled={!nombreCliente.trim() || !telefonoCliente.trim() || !selectedHora || isSubmitting} 
                  onClick={handleConfirm}
                >
                  <img src="/botones/boton_agendar_hora.png" alt="Confirmar Cita" style={{ height: '52px', objectFit: 'contain' }} />
                </button>
                <div style={{ fontSize: '0.85rem', color: 'var(--gold-jewel)', marginTop: '6px', fontWeight: 'bold' }}>
                  Total a pagar en local: ${totalServicios.toLocaleString('es-CL')}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
