import React, { useState, useEffect } from 'react';
import PortalCliente from './components/PortalCliente';
import PosTrabajador from './components/PosTrabajador';
import AdminDashboard from './components/AdminDashboard';
import Tienda from './components/Tienda';
import ErrorBoundary from './components/ErrorBoundary';
import BotonActualizarApp from './components/BotonActualizarApp';

export const API_URL = import.meta.env.VITE_API_URL || (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') ? 'http://127.0.0.1:8000' : '/backend');

function App() {
  const [session, setSession] = useState(null);
  // Vistas públicas: 'home', 'agendar_cita', 'tienda', 'login_staff'
  // Vistas privadas: 'cliente', 'trabajador', 'admin'
  const [view, setView] = useState('home'); 
  const [notificacionAdmin, setNotificacionAdmin] = useState(null);
  const [isRegistering, setIsRegistering] = useState(false);

  // Estados PWA / Instalación en Pantalla de Inicio
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);

  useEffect(() => {
    // Revisar si hay sesión guardada
    const saved = localStorage.getItem('user_session');
    const urlHash = (window.location.hash || '').toLowerCase();
    const urlSearch = (window.location.search || '').toLowerCase();
    const wantsSoftware = urlHash.includes('software') || urlHash.includes('admin') || urlHash.includes('staff') || urlSearch.includes('software') || urlSearch.includes('admin') || urlSearch.includes('staff');

    if (saved) {
      try {
        const data = JSON.parse(saved);
        setSession(data);
        setView(data.rol); // 'cliente', 'trabajador', 'admin'
      } catch (e) {
        localStorage.removeItem('user_session');
      }
    } else if (wantsSoftware) {
      setView('login_staff');
    }

    // Detectar si ya está instalada o en modo standalone
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) {
      setIsInstalled(true);
    }

    // Capturar evento de instalación de PWA (Chrome, Edge, Android)
    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choiceResult = await deferredPrompt.userChoice;
        if (choiceResult.outcome === 'accepted') {
          setIsInstalled(true);
        }
        setDeferredPrompt(null);
      } catch (err) {
        setShowInstallModal(true);
      }
    } else {
      setShowInstallModal(true);
    }
  };

  const logout = () => {
    localStorage.removeItem('user_session');
    setSession(null);
    setView('home');
  };

  const handleNuevoPedido = (pedido) => {
    setNotificacionAdmin(pedido);
    setTimeout(() => setNotificacionAdmin(null), 10000);
  };

  return (
    <>
      <div className="barber-pole-bg"></div>

      {notificacionAdmin && view === 'admin' && (
        <div style={{ position: 'fixed', top: '15px', right: '15px', left: '15px', background: 'var(--bg-lead)', border: '2px solid var(--green-emerald-light)', borderRadius: '10px', padding: '12px', zIndex: 2000, boxShadow: '0 10px 25px rgba(0,0,0,0.6)', maxWidth: '360px', margin: '0 auto', animation: 'slideIn 0.3s ease-out' }}>
          <h4 style={{ color: 'var(--green-emerald-light)', margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: '5px' }}>🔔 ¡NUEVO PEDIDO!</h4>
          <p style={{ margin: '0 0 4px 0', fontSize: '0.85rem' }}><strong>ID:</strong> {notificacionAdmin.id}</p>
          <p style={{ margin: '0 0 4px 0', fontSize: '0.85rem' }}><strong>Items:</strong> {notificacionAdmin.items}</p>
          <p style={{ margin: '0 0 8px 0', fontSize: '0.9rem', color: 'var(--gold-jewel)', fontWeight: 'bold' }}><strong>Total:</strong> ${notificacionAdmin.total.toLocaleString('es-CL')}</p>
          <button className="btn-primary" style={{ width: '100%', padding: '6px' }} onClick={() => setNotificacionAdmin(null)}>Entendido</button>
        </div>
      )}

      {/* --- MODAL GUÍA DE INSTALACIÓN DE APP / ACCESO DIRECTO --- */}
      {showInstallModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div className="card" style={{ maxWidth: '420px', width: '100%', border: '2px solid var(--gold-jewel)', padding: '24px', textAlign: 'center', position: 'relative', animation: 'slideIn 0.3s ease-out' }}>
            <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ width: '70px', marginBottom: '10px' }} />
            <h3 style={{ color: 'var(--gold-jewel)', margin: '0 0 6px 0', fontSize: '1.25rem', textTransform: 'uppercase' }}>Instalar La Romana App</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '20px' }}>
              Instala la aplicación en tu celular para tener acceso directo instantáneo y agendar tus horas más rápido.
            </p>

            <div style={{ textAlign: 'left', background: 'rgba(0,0,0,0.45)', borderRadius: '12px', padding: '16px', border: '1px solid rgba(212,175,55,0.2)', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <h4 style={{ color: 'var(--gold-jewel)', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '8px', margin: '0 0 6px 0' }}>
                  <span>🍏</span> En iPhone / iPad:
                </h4>
                <div style={{ fontSize: '0.8rem', color: '#ccc', lineHeight: '1.5', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <p style={{ margin: 0 }}>
                    <strong>• Si usas Safari:</strong> Toca el botón <strong>Compartir</strong> (icono <span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold' }}>⎋ / ⬆</span>) en la barra inferior ➡️ Selecciona <strong>"Agregar a pantalla de inicio"</strong> (➕) ➡️ <strong>Agregar</strong>.
                  </p>
                  <p style={{ margin: 0 }}>
                    <strong>• Si usas Microsoft Edge:</strong> Toca el menú inferior (icono <span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold' }}>☰ o ...</span>) ➡️ Toca <strong>"Compartir"</strong> ➡️ Selecciona <strong>"Agregar a pantalla de inicio"</strong> (➕).
                  </p>
                </div>
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '10px' }}>
                <h4 style={{ color: 'var(--gold-jewel)', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '8px', margin: '0 0 6px 0' }}>
                  <span>🤖</span> En Android (Chrome / Edge / Samsung):
                </h4>
                <ol style={{ margin: 0, paddingLeft: '20px', fontSize: '0.8rem', color: '#ccc', lineHeight: '1.5' }}>
                  <li>Toca los <strong>tres puntos</strong> (<span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold' }}>⋮</span>) en la esquina superior derecha.</li>
                  <li>Selecciona <strong>"Instalar aplicación"</strong> o <strong>"Agregar a pantalla principal"</strong> 📲.</li>
                  <li>Confirma tocando <strong>"Instalar"</strong>.</li>
                </ol>
              </div>
            </div>

            <button 
              className="btn-primary" 
              style={{ width: '100%', padding: '12px', fontWeight: 'bold' }}
              onClick={() => setShowInstallModal(false)}
            >
              ¡Entendido, gracias!
            </button>
          </div>
        </div>
      )}

      <div className="container">
        
        {/* --- BARRA SUPERIOR DE NAVEGACIÓN (RESPONSIVE) --- */}
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.08)', marginBottom: '20px' }}>
          <div 
            onClick={() => setView(session ? session.rol : 'home')} 
            style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', minWidth: 0 }}
          >
            <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ height: '40px', objectFit: 'contain', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--gold-jewel)', letterSpacing: '1px', textTransform: 'uppercase' }}>La Romana</h1>
              <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Barber Shop, Accesorios & Perfumería</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
            <BotonActualizarApp estilo="header" texto="Actualizar" />
            {session && (
              <div style={{ background: 'rgba(0,0,0,0.55)', padding: '5px 10px', borderRadius: '50px', display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid rgba(255,255,255,0.12)' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  {(session.usuario?.nombre || 'Usuario').split(' ')[0]} <strong style={{ color: 'var(--gold-jewel)' }}>({session.rol})</strong>
                </span>
                <button 
                  type="button"
                  onClick={logout} 
                  title="Cerrar Sesión" 
                  style={{ 
                    display: 'inline-flex', 
                    alignItems: 'center', 
                    gap: '4px',
                    background: 'rgba(231, 76, 60, 0.18)',
                    border: '1px solid #e74c3c',
                    color: '#ff6b6b',
                    borderRadius: '20px',
                    padding: '5px 10px',
                    fontSize: '0.75rem',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <span>🚪</span>
                  <span>Salir</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* --- 1. PANTALLA PRINCIPAL DE CLIENTES (AGENDA SEPARADA DEL SOFTWARE INTERNO) --- */}
        {view === 'home' && !session && (
          <div style={{ textAlign: 'center', padding: '10px 0', maxWidth: '600px', margin: '0 auto' }}>
            <img src="/Logo_romana_dorado.png" alt="LA ROMANA" style={{ width: '110px', marginBottom: '15px', filter: 'drop-shadow(0 0 18px rgba(218,165,32,0.35))' }} />
            <h1 style={{ color: 'var(--gold-jewel)', fontSize: '2.1rem', marginBottom: '8px', letterSpacing: '2px', textTransform: 'uppercase' }}>LA ROMANA</h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', marginBottom: '25px', lineHeight: '1.5' }}>
              Barbería clásica, productos capilares de alta gama y perfumería de autor.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '25px' }}>
              {/* Botón Principal Agendar Cita */}
              <button 
                className="btn-img-action" 
                style={{ width: '100%', maxWidth: '300px', margin: '0 auto' }}
                onClick={() => setView('agendar_cita')}
              >
                <img src="/botones/boton_agendar_hora.png" alt="Agendar Hora" style={{ height: '54px', objectFit: 'contain' }} />
              </button>

              {/* Botón Consultar / Cancelar Mi Hora */}
              <button
                type="button"
                className="btn-outline-gold"
                onClick={() => setView('mis_citas_cliente')}
                style={{
                  width: '100%',
                  maxWidth: '300px',
                  margin: '0 auto',
                  borderRadius: '50px',
                  padding: '12px 18px',
                  fontWeight: 'bold',
                  fontSize: '0.92rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: 'rgba(212, 175, 55, 0.1)'
                }}
              >
                <span>📅</span> Consultar / Cancelar Mi Hora
              </button>

              {/* Botón Ver Catálogo */}
              <button 
                className="btn-img-action" 
                style={{ width: '100%', maxWidth: '300px', margin: '0 auto' }}
                onClick={() => setView('tienda')}
              >
                <img src="/botones/ver_catalogo.png" alt="Ver Catálogo" style={{ height: '54px', objectFit: 'contain' }} />
              </button>

              {/* Botón Instalar App (Acceso Directo Móvil) */}
              <button 
                className="btn-install-pwa" 
                onClick={handleInstallClick}
                title="Instalar Acceso Directo en tu Celular"
                style={{
                  width: '100%',
                  maxWidth: '300px',
                  margin: '4px auto 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '12px',
                  padding: '10px 18px',
                  borderRadius: '50px',
                  border: '2px solid var(--gold-jewel)',
                  background: 'linear-gradient(135deg, rgba(212, 175, 55, 0.22), rgba(18, 18, 18, 0.95))',
                  backdropFilter: 'blur(10px)',
                  color: 'var(--gold-jewel)',
                  cursor: 'pointer',
                  boxShadow: '0 4px 15px rgba(212, 175, 55, 0.25)',
                  transition: 'all 0.25s ease'
                }}
              >
                <span style={{ fontSize: '1.45rem', lineHeight: 1 }}>📲</span>
                <div style={{ textAlign: 'left', display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: '0.92rem', fontWeight: 'bold', letterSpacing: '0.8px', textTransform: 'uppercase' }}>
                    {isInstalled ? 'App Instalada' : 'Instalar App'}
                  </span>
                  <span style={{ fontSize: '0.68rem', color: '#ccc', textTransform: 'none', fontWeight: 'normal' }}>
                    {isInstalled ? 'Acceso directo listo ✓' : 'Acceso directo en pantalla de inicio'}
                  </span>
                </div>
              </button>

              {/* Botón para Actualizar App y Limpiar Caché en Móvil */}
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: '6px' }}>
                <BotonActualizarApp 
                  texto="Actualizar App (Borrar Caché)" 
                  style={{ 
                    padding: '8px 18px', 
                    fontSize: '0.82rem',
                    background: 'rgba(0,0,0,0.4)',
                    borderColor: 'rgba(212,175,55,0.4)'
                  }} 
                />
              </div>
            </div>
          </div>
        )}

        {/* --- 2. VISTA DE AGENDA DE CLIENTES (SIN RUT: SOLO NOMBRE Y WHATSAPP) --- */}
        {(view === 'agendar_cita' || view === 'mis_citas_cliente') && !session && (
          <PortalCliente 
            session={session} 
            initialModoVista={view === 'mis_citas_cliente' ? 'mis_citas' : 'agendar'}
            onBackToHome={() => setView('home')} 
            onGoToTienda={() => setView('tienda')} 
          />
        )}

        {/* --- 3. VISTA DE TIENDA / CATÁLOGO (DIRECTA O LOGUEADO) --- */}
        {(view === 'tienda' || (view === 'tienda_cliente' && session)) && (
          <Tienda 
            session={session} 
            onNuevoPedido={handleNuevoPedido} 
            onBackToHome={() => setView(session ? session.rol : 'home')} 
            onGoToCitas={() => setView(session ? 'cliente' : 'agendar_cita')} 
          />
        )}

        {/* --- 4. SOFTWARE INTERNO SEPARADO (ACCESO EXCLUSIVO STAFF & ADMINISTRACIÓN) --- */}
        {view === 'login_staff' && !session && (
          <div className="card" style={{ textAlign: 'center', maxWidth: '400px', margin: '20px auto', border: '2px solid var(--gold-jewel)', padding: '28px 22px', boxShadow: '0 15px 40px rgba(0,0,0,0.8)' }}>
            <div style={{ marginBottom: '12px' }}>
              <img src="/Logo_romana_dorado.png" alt="La Romana Software" style={{ width: '70px', marginBottom: '8px' }} />
              <h2 style={{ color: 'var(--gold-jewel)', margin: '0 0 4px 0', fontSize: '1.25rem', textTransform: 'uppercase', letterSpacing: '1px' }}>
                Software de Gestión
              </h2>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Acceso interno exclusivo para Administración y Barberos
              </span>
            </div>

            <form onSubmit={async (e) => {
              e.preventDefault();
              const identificador = e.target.identificador.value;
              const password = e.target.password.value;
              
              try {
                const response = await fetch(`${API_URL}/auth.php`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ identificador, password, login_type: 'standard' })
                });
                const data = await response.json();
                
                if (data.status === 'success') {
                  localStorage.setItem('user_session', JSON.stringify(data));
                  setSession(data);
                  setView(data.rol);
                } else {
                  alert(data.error);
                }
              } catch (err) {
                alert('Error conectando al backend PHP.');
              }
            }} style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '18px', marginTop: '16px' }}>
              
              <input type="text" name="identificador" className="input-field" placeholder="Correo Electrónico (ej: admin@laromana.cl)" required style={{ marginBottom: 0 }} />
              <input type="password" name="password" className="input-field" placeholder="Contraseña" required style={{ marginBottom: 0 }} />
              
              <button type="submit" className="btn-primary" style={{ width: '100%', padding: '13px', fontWeight: 'bold', fontSize: '0.95rem' }}>
                🔐 Ingresar al Software
              </button>
            </form>
            
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
              <button 
                type="button"
                onClick={() => setView('home')} 
                className="btn-outline-gold"
                style={{ width: '100%', padding: '10px', fontSize: '0.82rem' }}
              >
                ← Volver a la Agenda Pública de Clientes
              </button>
            </div>
          </div>
        )}

        {/* --- VISTAS PRIVADAS (CON SESIÓN INICIADA) --- */}
        {session && view === 'cliente' && (
          <>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginBottom: '15px' }}>
              <button 
                className="btn-img-action" 
                style={{ width: '150px' }} 
                onClick={() => setView('cliente')}
              >
                <img src="/botones/boton_agendar_hora.png" alt="Reservar Cita" style={{ height: '42px', objectFit: 'contain' }} />
              </button>
              <button 
                className="btn-img-action" 
                style={{ width: '150px' }} 
                onClick={() => setView('tienda_cliente')}
              >
                <img src="/botones/ver_catalogo.png" alt="Catálogo" style={{ height: '42px', objectFit: 'contain' }} />
              </button>
            </div>
            <PortalCliente session={session} onGoToTienda={() => setView('tienda_cliente')} />
          </>
        )}

        {session && view === 'trabajador' && (
          <ErrorBoundary fallbackTitle="Error en Panel de Staff">
            <PosTrabajador session={session} logout={logout} />
          </ErrorBoundary>
        )}
        {session && view === 'admin' && (
          <ErrorBoundary fallbackTitle="Error en Panel de Administración">
            <AdminDashboard session={session} logout={logout} />
          </ErrorBoundary>
        )}

        {/* --- REDES SOCIALES Y CRÉDITOS AL FINAL DEL APARTADO DE CLIENTES --- */}
        {view !== 'admin' && view !== 'trabajador' && (
          <footer style={{ textAlign: 'center', marginTop: '40px', padding: '20px 10px 85px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <p style={{ color: 'var(--gold-jewel)', fontSize: '0.85rem', fontWeight: 'bold', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '6px' }}>
              💈 LA ROMANA BARBER SHOP Y ACCESORIOS / PERFUMERÍA
            </p>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '16px' }}>
              ¿Tienes dudas o consultas? Escríbenos en nuestras redes oficiales:
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '20px', alignItems: 'center' }}>
              <a href="https://wa.me/56935379392" target="_blank" rel="noreferrer" className="btn-img-action" title="WhatsApp">
                <img src="/botones/boton_wasap.png" alt="WhatsApp" style={{ height: '42px', objectFit: 'contain' }} />
              </a>
              <a href="https://www.instagram.com/la_romana_cl/" target="_blank" rel="noreferrer" className="btn-img-action" title="Instagram">
                <img src="/botones/boton_insta.png" alt="Instagram" style={{ height: '42px', objectFit: 'contain' }} />
              </a>
            </div>

            {/* Créditos de Desarrollo PCG SpA + Acceso discreto a Software Interno */}
            <div style={{ marginTop: '30px', paddingTop: '15px', borderTop: '1px solid rgba(255,255,255,0.05)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', letterSpacing: '0.3px' }}>
                Este software es creado por:
              </span>
              <a 
                href="https://www.instagram.com/pcg_servicio_tecnico/" 
                target="_blank" 
                rel="noreferrer"
                title="Desarrollado por PCG SpA"
                style={{ 
                  display: 'inline-flex', 
                  alignItems: 'center', 
                  gap: '10px', 
                  textDecoration: 'none', 
                  background: 'rgba(255,255,255,0.04)', 
                  padding: '8px 18px', 
                  borderRadius: '30px', 
                  border: '1px solid rgba(255,255,255,0.1)',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
                  transition: 'all 0.2s ease'
                }}
              >
                <img src="/logo_pcg.png" alt="PCG SpA" style={{ height: '24px', objectFit: 'contain', background: '#fff', borderRadius: '4px', padding: '2px 4px' }} />
                <span style={{ fontSize: '0.8rem', color: '#fff', fontWeight: 'bold' }}>PCG SpA</span>
                <span style={{ fontSize: '0.75rem', color: '#f39c12', display: 'flex', alignItems: 'center', gap: '3px' }}>
                  📸 @pcg_servicio_tecnico
                </span>
              </a>

              {!session && view !== 'login_staff' && (
                <button
                  type="button"
                  onClick={() => setView('login_staff')}
                  style={{
                    marginTop: '6px',
                    background: 'transparent',
                    border: '1px solid rgba(255,255,255,0.12)',
                    color: '#777',
                    fontSize: '0.72rem',
                    padding: '4px 12px',
                    borderRadius: '20px',
                    cursor: 'pointer'
                  }}
                >
                  🔒 Acceso Software Interno (Staff / Admin)
                </button>
              )}
            </div>
          </footer>
        )}
      </div>

      {/* --- BARRA INFERIOR DE NAVEGACIÓN EXCLUSIVA PARA CLIENTES (SEPARADA DEL SOFTWARE) --- */}
      {view !== 'admin' && view !== 'trabajador' && view !== 'login_staff' && (
        <nav className="mobile-bottom-nav">
          <button 
            className={`mobile-nav-item ${(view === 'home' || view === 'agendar_cita') ? 'active' : ''}`}
            onClick={() => setView('agendar_cita')}
          >
            <span className="mobile-nav-icon">✂️</span>
            <span>Agendar</span>
          </button>

          <button 
            className={`mobile-nav-item ${view === 'mis_citas_cliente' ? 'active' : ''}`}
            onClick={() => setView('mis_citas_cliente')}
          >
            <span className="mobile-nav-icon">📅</span>
            <span>Mis Citas</span>
          </button>

          <button 
            className={`mobile-nav-item ${(view === 'tienda' || view === 'tienda_cliente') ? 'active' : ''}`}
            onClick={() => setView(session ? 'tienda_cliente' : 'tienda')}
          >
            <span className="mobile-nav-icon">🛍️</span>
            <span>Catálogo</span>
          </button>
        </nav>
      )}
    </>
  );
}

export default App;
