import React, { useState, useEffect, useRef } from 'react';
import { API_URL } from '../App';
import { LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import ErrorBoundary from './ErrorBoundary';
import { resolveImageUrl } from '../utils/imageHelper';
import { printThermalTicket, printLiquidacionTicket } from '../utils/printTicket';
import { formatRut } from '../utils/rut';
import BotonActualizarApp from './BotonActualizarApp';

const formatDateYMD = (d = new Date()) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const isFechaValida = (ymd) => {
  if (!ymd || typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const yr = parseInt(ymd.slice(0, 4), 10);
  return yr >= 2024 && yr <= 2035;
};

const parseProdImages = (imagenUrl) => {
  if (!imagenUrl) return [];
  if (Array.isArray(imagenUrl)) return imagenUrl.flatMap(parseProdImages).filter(Boolean);
  const str = String(imagenUrl).trim();
  if (!str) return [];
  // Evita romper imágenes Base64 ("data:image/...;base64,PAYLOAD")
  if (str.includes('data:image/')) {
    const parts = str.split(',');
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i].trim();
      if (!cur) continue;
      if (/^data:image\/[^;]+;base64$/i.test(cur) && i + 1 < parts.length) {
        out.push(`${cur},${parts[i + 1].trim()}`);
        i++;
      } else {
        out.push(cur);
      }
    }
    return out.filter(Boolean);
  }
  return str.split(',').map(s => s.trim()).filter(Boolean);
};

// Resuelve imágenes de un ítem de pedido/ticket con respaldo automático en el catálogo cargado
const resolveDetalleImages = (det, catalogo = []) => {
  const direct = parseProdImages(det?.imagen_url);
  if (direct.length > 0) return direct;
  if (!Array.isArray(catalogo) || catalogo.length === 0) return [];
  const pid = det?.producto_id ? Number(det.producto_id) : null;
  const pname = String(det?.producto || det?.nombre || '').trim().toLowerCase();
  const match = catalogo.find(pr =>
    (pid && Number(pr.id) === pid) ||
    (pname && String(pr.nombre || '').trim().toLowerCase() === pname)
  );
  return match ? parseProdImages(match.imagen_url) : [];
};

const HORAS_CALENDARIO = [];
for (let h = 10; h <= 19; h++) {
  HORAS_CALENDARIO.push(`${String(h).padStart(2, '0')}:00`);
  if (h < 19) HORAS_CALENDARIO.push(`${String(h).padStart(2, '0')}:30`);
}

export default function AdminDashboard({ session, logout }) {
  const [tab, setTab] = useState('dashboard');
  const [windowWidth, setWindowWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      setWindowWidth(width);
      if (width < 768) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isMobile = windowWidth < 768;
  const isTablet = windowWidth >= 768 && windowWidth < 1024;
  const isCompact = !isMobile && (isTablet || isSidebarCollapsed);

  // Datos Bodega
  const [productos, setProductos] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [editingProd, setEditingProd] = useState(null);
  const [subiendoImagenProd, setSubiendoImagenProd] = useState(false);
  const [previewGaleriaAdmin, setPreviewGaleriaAdmin] = useState(null);

  // Datos Equipo
  const [trabajadores, setTrabajadores] = useState([]);
  const [editingTrabajador, setEditingTrabajador] = useState(null);
  const [subiendoFotoBarbero, setSubiendoFotoBarbero] = useState(false);

  // Datos Servicios
  const [servicios, setServicios] = useState([]);
  const [editingServicio, setEditingServicio] = useState(null);

  // Datos Dashboard Real
  const [metrics, setMetrics] = useState({ ingresos_totales: 0, citas_atendidas: 0, ventas_tienda: 0, total_pedidos: 0, decants_mes: 0 });
  const [citasCalendario, setCitasCalendario] = useState([]);
  const [crmClientes, setCrmClientes] = useState([]);
  const [chartData, setChartData] = useState([]);
  
  // Caja y CRM extra
  const [citasCaja, setCitasCaja] = useState([]);
  const [comisionesConfig, setComisionesConfig] = useState({ porcentaje_barbero: 60, porcentaje_tienda: 40 });
  const [porcentajesBarberosEdit, setPorcentajesBarberosEdit] = useState({});
  const [guardandoPorcentajeId, setGuardandoPorcentajeId] = useState(null);

  // Datos Pedidos / Tickets (Tienda y Salón)
  const [pedidosAdmin, setPedidosAdmin] = useState([]);
  const [pedidosSearch, setPedidosSearch] = useState('');
  const [pedidosSortOrder, setPedidosSortOrder] = useState('fecha_desc'); // 'fecha_desc', 'fecha_asc', 'monto_desc', 'monto_asc', 'id_desc'
  const [pedidosFiltroEstado, setPedidosFiltroEstado] = useState('todos'); // 'todos', 'Pendiente', 'Preparando', 'Pagado', 'Entregado', 'Cancelado'
  const [pedidosFiltroFecha, setPedidosFiltroFecha] = useState('todos'); // 'todos', 'hoy', 'ayer', '7dias', 'mes', 'custom'
  const [pedidosFechaDesde, setPedidosFechaDesde] = useState('');
  const [pedidosFechaHasta, setPedidosFechaHasta] = useState('');
  const [ticketDetalleModal, setTicketDetalleModal] = useState(null);

  // Datos de Liquidación y Comisiones de Barberos
  const [liqPeriodo, setLiqPeriodo] = useState('este_mes');
  const [liqFechaInicio, setLiqFechaInicio] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [liqFechaFin, setLiqFechaFin] = useState(() => {
    const d = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [liqBarberoId, setLiqBarberoId] = useState('todos');
  const [liquidacionData, setLiquidacionData] = useState(null);
  const [loadingLiquidacion, setLoadingLiquidacion] = useState(false);
  const [barberoDetalleModal, setBarberoDetalleModal] = useState(null);

  // Mantener filtros de analítica protegidos frente a actualizaciones
  const liqAbortControllerRef = useRef(null);
  const liqReqIdRef = useRef(0);
  const liqFiltrosRef = useRef({
    inicio: liqFechaInicio,
    fin: liqFechaFin,
    barbero: liqBarberoId
  });

  useEffect(() => {
    liqFiltrosRef.current = {
      inicio: liqFechaInicio,
      fin: liqFechaFin,
      barbero: liqBarberoId
    };
  }, [liqFechaInicio, liqFechaFin, liqBarberoId]);

  // Registro y Control de Pagos a Trabajadores
  const [pagoModalData, setPagoModalData] = useState(null);
  const [guardandoPago, setGuardandoPago] = useState(false);
  const [historialPagosModal, setHistorialPagosModal] = useState(false);
  const [historialPagosData, setHistorialPagosData] = useState([]);
  const [loadingHistorialPagos, setLoadingHistorialPagos] = useState(false);
  const [filtroHistorialBarbero, setFiltroHistorialBarbero] = useState('todos');

  // Datos Analitica Custom
  const [customCharts, setCustomCharts] = useState([]);
  
  // Calendario Interactivo
  const [hoyStr, setHoyStr] = useState(() => formatDateYMD(new Date()));
  const [fechaCalendario, setFechaCalendario] = useState(() => formatDateYMD(new Date()));
  const [vistaCalendario, setVistaCalendario] = useState('dia'); // dia, semana, mes
  const [showModalCita, setShowModalCita] = useState(false);
  const [nuevaCitaForm, setNuevaCitaForm] = useState({
    fecha: formatDateYMD(new Date()),
    rut: '',
    nombre: '',
    telefono: '',
    trabajador_id: '',
    hora: '10:00',
    servicio_id: '',
    monto: '',
    marcar_pagada: false,
    metodo_pago: 'Efectivo',
    descuento: 0
  });
  const [sugerenciasCitaRut, setSugerenciasCitaRut] = useState([]);
  const [buscandoClienteCita, setBuscandoClienteCita] = useState(false);
  const [showDropdownCitaRut, setShowDropdownCitaRut] = useState(false);
  const [clienteCitaEncontrado, setClienteCitaEncontrado] = useState(null);
  const [filtroBarberoCal, setFiltroBarberoCal] = useState('');
  const [citaDetalleModal, setCitaDetalleModal] = useState(null);
  const [editandoClienteModal, setEditandoClienteModal] = useState(false);
  const [nuevoNombreClienteModal, setNuevoNombreClienteModal] = useState('');
  const [actualizandoCita, setActualizandoCita] = useState(false);

  // Modales Extra
  const [cobroActivo, setCobroActivo] = useState(null);
  const [historialCRMActivo, setHistorialCRMActivo] = useState(null);
  const [historialData, setHistorialData] = useState({ citas: [], recompensas: [], cortes_mes: 0 });
  const [filtroBarberoDashboard, setFiltroBarberoDashboard] = useState('');
  const [showPremioModal, setShowPremioModal] = useState(false);
  const [clientePremio, setClientePremio] = useState(null);
  const [premioModalTipo, setPremioModalTipo] = useState('decant'); // 'decant', 'producto' o 'personalizado'
  const [premioDecantRapido, setPremioDecantRapido] = useState('Decant Creed Aventus 10ml');
  const [premioPersonalizadoTexto, setPremioPersonalizadoTexto] = useState('');
  const [premioProductoId, setPremioProductoId] = useState('');
  const [isSubmittingPremio, setIsSubmittingPremio] = useState(false);
  const [metaCortesPremio, setMetaCortesPremio] = useState(3);
  const [guardandoMeta, setGuardandoMeta] = useState(false);
  const [historialCRMTab, setHistorialCRMTab] = useState('visitas'); // 'visitas' o 'regalos'
  const [toast, setToast] = useState(null); // { message: '', type: 'success'|'error' }

  // Estados para Creación y Búsqueda Rápida de Clientes en CRM
  const [showNuevoClienteModal, setShowNuevoClienteModal] = useState(false);
  const [nuevoClienteForm, setNuevoClienteForm] = useState({ rut: '', nombre: '', email: '', telefono: '', cortes_acumulados: 0, notas_crm: '', password: '123456' });
  const [guardandoCliente, setGuardandoCliente] = useState(false);
  const [showEditarClienteModal, setShowEditarClienteModal] = useState(false);
  const [clienteAEditar, setClienteAEditar] = useState(null);
  const [guardandoEditarCliente, setGuardandoEditarCliente] = useState(false);
  const [clienteAEliminar, setClienteAEliminar] = useState(null);
  const [eliminandoCliente, setEliminandoCliente] = useState(false);
  const [crmSearch, setCrmSearch] = useState('');

  // Estados para Venta Directa de Catálogo en Caja (POS)
  const [showVentaCatalogoModal, setShowVentaCatalogoModal] = useState(false);
  const [ventaCatalogoForm, setVentaCatalogoForm] = useState({
    rut: '',
    nombre: '',
    telefono: '',
    email: '',
    cliente_id: null,
    metodo_pago: 'Efectivo',
    descuento: 0
  });
  const [sugerenciasVentaRut, setSugerenciasVentaRut] = useState([]);
  const [buscandoClienteVenta, setBuscandoClienteVenta] = useState(false);
  const [showDropdownVentaRut, setShowDropdownVentaRut] = useState(false);
  const [clienteVentaEncontrado, setClienteVentaEncontrado] = useState(null);
  const [carritoVenta, setCarritoVenta] = useState([]);
  const [catVentaFiltro, setCatVentaFiltro] = useState('todas');
  const [busquedaProdVenta, setBusquedaProdVenta] = useState('');
  const [guardandoVentaCatalogo, setGuardandoVentaCatalogo] = useState(false);
  const [imprimirBoletaVenta, setImprimirBoletaVenta] = useState(true);

  // Estados para Registro e Historial de Ventas y Boletas en Caja
  const [cajaSubTab, setCajaSubTab] = useState('vender'); // 'vender', 'cobros', 'boletas'
  const [ventasCajaHoy, setVentasCajaHoy] = useState([]);
  const [filtroTipoVentaCaja, setFiltroTipoVentaCaja] = useState('todas'); // 'todas', 'corte', 'producto'
  const [busquedaVentaCaja, setBusquedaVentaCaja] = useState('');
  const [frecuenciaPagoConfig, setFrecuenciaPagoConfig] = useState('quincenal');
  const [guardandoFrecuenciaPago, setGuardandoFrecuenciaPago] = useState(false);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const [estadoCaja, setEstadoCaja] = useState(null);
  const [datosCaja, setDatosCaja] = useState(null);
  const [showAbrirCaja, setShowAbrirCaja] = useState(false);
  const [showCerrarCaja, setShowCerrarCaja] = useState(false);
  const [efectivoInicialForm, setEfectivoInicialForm] = useState('');

  const [reportForm, setReportForm] = useState({ 
    metric: 'ingresos_cortes', 
    groupBy: 'fecha', 
    startDate: formatDateYMD(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), 
    endDate: formatDateYMD(new Date()), 
    chartType: 'line', 
    title: '' 
  });

  useEffect(() => {
    fetch(`${API_URL}/api.php?action=get_fecha_servidor`)
      .then(r => r.json())
      .then(srv => {
        if (srv && srv.fecha_hoy) {
          const localHoy = formatDateYMD(new Date());
          setHoyStr(srv.fecha_hoy);
          const [sy, sm] = srv.fecha_hoy.split('-').map(Number);
          const srvInicioMes = `${sy}-${String(sm).padStart(2, '0')}-01`;
          const srvFinMes = formatDateYMD(new Date(sy, sm, 0, 12, 0, 0));
          if (localHoy !== srv.fecha_hoy) {
            setFechaCalendario(prev => (prev === localHoy || !isFechaValida(prev)) ? srv.fecha_hoy : prev);
            setNuevaCitaForm(prev => (prev.fecha === localHoy || !isFechaValida(prev.fecha)) ? { ...prev, fecha: srv.fecha_hoy } : prev);
            setReportForm(prev => (!isFechaValida(prev.startDate) || !isFechaValida(prev.endDate) || prev.endDate === localHoy)
              ? { ...prev, startDate: srvInicioMes, endDate: srv.fecha_hoy }
              : prev
            );
            setLiqFechaInicio(prev => (!isFechaValida(prev) || prev.slice(0, 7) === localHoy.slice(0, 7)) ? srvInicioMes : prev);
            setLiqFechaFin(prev => (!isFechaValida(prev) || prev.slice(0, 7) === localHoy.slice(0, 7)) ? srvFinMes : prev);
          }
        }
      })
      .catch(() => {});
  }, []);

  const generarGrafico = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=get_custom_analytics`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(reportForm)
      });
      const data = await res.json();
      
      const rawList = data.aggregated || (Array.isArray(data) ? data : []);
      const formattedData = rawList.map(item => ({
        label: String(item.label ?? ''),
        valor: Number(item.valor || 0)
      })).filter(item => item.valor > 0 || rawList.length <= 3);

      if (formattedData.length === 0) {
        alert("No se encontraron registros en el período y filtros seleccionados.");
        return;
      }

      const newChart = {
        id: Date.now(),
        config: { ...reportForm, title: reportForm.title || `Reporte ${customCharts.length + 1}` },
        data: formattedData,
        details: data.details || []
      };
      
      setCustomCharts([newChart, ...customCharts]);
    } catch (err) {
      alert("Error generando gráfico: " + err.message);
    }
  };

  const exportarExcel = async () => {
    if (customCharts.length === 0) return alert("Primero genera algunos gráficos para exportar.");
    
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'La Romana Back-Office';
    
    customCharts.forEach((chart, index) => {
      // 1. Hoja de Resumen (Gráfico)
      let summaryName = `R${index+1} ` + chart.config.title.substring(0, 20).replace(/[\\/*?:[\]]/g, '');
      const wsSummary = workbook.addWorksheet(summaryName);
      
      const isMoney = chart.config.metric.includes('ingresos');
      
      wsSummary.columns = [
        { header: 'ETIQUETA', key: 'label', width: 30 },
        { header: 'VALOR', key: 'valor', width: 20, style: { numFmt: isMoney ? '"$"#,##0' : '#,##0' } }
      ];
      
      wsSummary.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      wsSummary.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
      wsSummary.getRow(1).border = { bottom: { style: 'thick', color: { argb: 'FFD4AF37' } } };
      
      chart.data.forEach(d => {
        // Asegurar que el valor sea un número limpio sin decimales si no se necesitan, aunque el estilo se encargará visualmente.
        wsSummary.addRow({ label: d.label, valor: Number(d.valor) });
      });
      
      // 2. Hoja de Detalles (Transacciones)
      if (chart.details && chart.details.length > 0) {
        let detailsName = `Det${index+1} ` + chart.config.title.substring(0, 20).replace(/[\\/*?:[\]]/g, '');
        const wsDetails = workbook.addWorksheet(detailsName);
        
        const keys = Object.keys(chart.details[0]);
        wsDetails.columns = keys.map(k => {
          let numFmt = undefined;
          const keyLower = k.toLowerCase();
          if (['monto', 'precio_cobrado', 'precio_unitario', 'subtotal'].includes(keyLower)) numFmt = '"$"#,##0';
          else if (['cantidad'].includes(keyLower)) numFmt = '#,##0';
          
          return { header: k.toUpperCase(), key: k, width: 25, style: numFmt ? { numFmt } : {} };
        });
        
        wsDetails.getRow(1).font = { bold: true, color: { argb: 'FF000000' } };
        wsDetails.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4AF37' } }; // Fondo dorado
        wsDetails.getRow(1).border = { bottom: { style: 'thin', color: { argb: 'FF000000' } } };
        
        chart.details.forEach(d => {
          // Convertir campos numéricos a Number para que Excel los formatee correctamente
          const rowData = { ...d };
          keys.forEach(k => {
            if (['monto', 'precio_cobrado', 'precio_unitario', 'subtotal', 'cantidad', 'valor'].includes(k.toLowerCase())) {
              rowData[k] = Number(rowData[k]);
            }
          });
          wsDetails.addRow(rowData);
        });
      }
    });
    
    const buffer = await workbook.xlsx.writeBuffer();
    saveAs(new Blob([buffer]), `Analitica_LaRomana_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const borrarGrafico = (id) => {
    setCustomCharts(customCharts.filter(c => c.id !== id));
  };

  useEffect(() => {
    const fetchData = (isInterval = false) => {
      // Si hay un modal de cobro o edición abierto, no interferir con la interacción del usuario
      if (cobroActivo || showModalCita || showNuevoClienteModal || ticketDetalleModal || pagoModalData || showAbrirCaja || showCerrarCaja || showPremioModal || barberoDetalleModal || historialPagosModal || showVentaCatalogoModal) {
        return;
      }

      if (tab === 'dashboard') cargarDashboard();
      if (tab === 'bodega') cargarBodega();
      if (tab === 'equipo') cargarEquipo();
      if (tab === 'servicios') cargarServicios();
      if (tab === 'pedidos') cargarPedidosAdmin();
      if (tab === 'caja') {
        cargarCaja();
        cargarBodega();
      }
      if (tab === 'analitica') {
        // En analítica desactivamos la actualización automática por intervalo/polling.
        // Solo se carga al entrar a la pestaña (isInterval === false), respetando siempre los filtros seleccionados por el usuario.
        if (!isInterval) {
          cargarLiquidaciones(liqFiltrosRef.current.inicio, liqFiltrosRef.current.fin, liqFiltrosRef.current.barbero);
          cargarEquipo();
        }
      }
      if (tab === 'crm') {
        cargarCRM();
        cargarBodega();
      }
      if (tab === 'calendario') {
         cargarEquipo();
         cargarServicios();
         cargarCalendario(fechaCalendario, vistaCalendario);
      }
    };

    fetchData(false); // Carga inicial al entrar o cambiar de pestaña

    // Polling cada 10 segundos para mantener datos operativos en tiempo real (excluye analítica)
    const intervalId = setInterval(() => fetchData(true), 10000);

    const onFocus = () => {
      if (tab !== 'analitica') fetchData(false);
    };
    const onVisibilityChange = () => {
      if (!document.hidden && tab !== 'analitica') fetchData(false);
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [tab, fechaCalendario, vistaCalendario]);

  const aplicarPeriodoLiquidacion = (tipo, barberoParam) => {
    setLiqPeriodo(tipo);
    const baseYmd = isFechaValida(hoyStr) ? hoyStr : formatDateYMD(new Date());
    const [hy, hm, hd] = baseYmd.split('-').map(Number);
    const hoy = new Date(hy, hm - 1, hd, 12, 0, 0);
    let inicio = '';
    let fin = formatDateYMD(hoy);
    const barberoActual = barberoParam !== undefined ? barberoParam : (liqBarberoId || liqFiltrosRef.current?.barbero || 'todos');

    if (tipo === 'custom') {
      cargarLiquidaciones(liqFechaInicio, liqFechaFin, barberoActual);
      return;
    }

    if (tipo === 'esta_quincena') {
      const dia = hoy.getDate();
      const mesStr = String(hoy.getMonth() + 1).padStart(2, '0');
      const anio = hoy.getFullYear();
      if (dia <= 15) {
        inicio = `${anio}-${mesStr}-01`;
        fin = `${anio}-${mesStr}-15`;
      } else {
        inicio = `${anio}-${mesStr}-16`;
        const endOfMonth = new Date(anio, hoy.getMonth() + 1, 0, 12, 0, 0);
        fin = formatDateYMD(endOfMonth);
      }
    } else if (tipo === 'quincena_anterior') {
      const dia = hoy.getDate();
      if (dia <= 15) {
        // 2da quincena del mes anterior
        const prevMonthDate = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1, 12, 0, 0);
        const anioPrev = prevMonthDate.getFullYear();
        const mesPrevStr = String(prevMonthDate.getMonth() + 1).padStart(2, '0');
        inicio = `${anioPrev}-${mesPrevStr}-16`;
        const endOfPrevMonth = new Date(anioPrev, prevMonthDate.getMonth() + 1, 0, 12, 0, 0);
        fin = formatDateYMD(endOfPrevMonth);
      } else {
        // 1ra quincena del mes actual
        const mesStr = String(hoy.getMonth() + 1).padStart(2, '0');
        const anio = hoy.getFullYear();
        inicio = `${anio}-${mesStr}-01`;
        fin = `${anio}-${mesStr}-15`;
      }
    } else if (tipo === 'esta_semana') {
      const day = hoy.getDay();
      const diff = hoy.getDate() - day + (day === 0 ? -6 : 1);
      const startOfWeek = new Date(hoy.getFullYear(), hoy.getMonth(), diff, 12, 0, 0);
      inicio = formatDateYMD(startOfWeek);
      const endOfWeek = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + 6, 12, 0, 0);
      fin = formatDateYMD(endOfWeek);
    } else if (tipo === 'semana_anterior') {
      const day = hoy.getDay();
      const diff = hoy.getDate() - day + (day === 0 ? -6 : 1) - 7;
      const startOfPrevWeek = new Date(hoy.getFullYear(), hoy.getMonth(), diff, 12, 0, 0);
      inicio = formatDateYMD(startOfPrevWeek);
      const endOfPrevWeek = new Date(startOfPrevWeek.getFullYear(), startOfPrevWeek.getMonth(), startOfPrevWeek.getDate() + 6, 12, 0, 0);
      fin = formatDateYMD(endOfPrevWeek);
    } else if (tipo === 'este_mes') {
      inicio = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`;
      const endOfMonth = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0, 12, 0, 0);
      fin = formatDateYMD(endOfMonth);
    } else if (tipo === 'mes_anterior') {
      const prevMonth = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1, 12, 0, 0);
      inicio = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}-01`;
      const endOfPrevMonth = new Date(hoy.getFullYear(), hoy.getMonth(), 0, 12, 0, 0);
      fin = formatDateYMD(endOfPrevMonth);
    } else if (tipo === 'ultimos_30') {
      const hace30 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 30, 12, 0, 0);
      inicio = formatDateYMD(hace30);
      fin = formatDateYMD(hoy);
    }

    if (inicio && isFechaValida(inicio) && isFechaValida(fin)) {
      setLiqFechaInicio(inicio);
      setLiqFechaFin(fin);
      cargarLiquidaciones(inicio, fin, barberoActual);
    }
  };

  const handleCambioBarberoLiquidacion = (barberoIdSeleccionado) => {
    const bId = barberoIdSeleccionado;
    setLiqBarberoId(bId);
    if (bId !== 'todos') {
      const bObj = (trabajadores || []).find(t => String(t.id) === String(bId));
      if (bObj && bObj.frecuencia_pago) {
        const freqBarbero = bObj.frecuencia_pago;
        setFrecuenciaPagoConfig(freqBarbero);
        if (freqBarbero === 'quincenal') {
          aplicarPeriodoLiquidacion('esta_quincena', bId);
          return;
        } else if (freqBarbero === 'mensual') {
          aplicarPeriodoLiquidacion('este_mes', bId);
          return;
        } else if (freqBarbero === 'semanal') {
          aplicarPeriodoLiquidacion('esta_semana', bId);
          return;
        }
      }
    }
    cargarLiquidaciones(liqFechaInicio, liqFechaFin, bId);
  };

  const guardarFrecuenciaPago = async (nuevaFreq, barberoIdParam) => {
    const freq = nuevaFreq || frecuenciaPagoConfig;
    const targetId = barberoIdParam !== undefined ? barberoIdParam : (liqBarberoId !== 'todos' ? liqBarberoId : null);
    setGuardandoFrecuenciaPago(true);
    try {
      const payload = { frecuencia_pago_barberos: freq };
      if (targetId) {
        payload.barbero_id = targetId;
      }
      const res = await fetch(`${API_URL}/admin_api.php?action=set_pago_config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.status === 'success') {
        setFrecuenciaPagoConfig(freq);
        if (targetId) {
          setTrabajadores(prev => prev.map(t => String(t.id) === String(targetId) ? { ...t, frecuencia_pago: freq } : t));
          const targetObj = (trabajadores || []).find(t => String(t.id) === String(targetId));
          const bNom = targetObj ? targetObj.nombre : 'Barbero';
          showToast(`Frecuencia de ${bNom} actualizada a: ${freq.toUpperCase()}`, 'success');
          if (freq === 'quincenal') aplicarPeriodoLiquidacion('esta_quincena', targetId);
          else if (freq === 'mensual') aplicarPeriodoLiquidacion('este_mes', targetId);
          else if (freq === 'semanal') aplicarPeriodoLiquidacion('esta_semana', targetId);
        } else {
          showToast(`Frecuencia predeterminada establecida a: ${freq.toUpperCase()}`, 'success');
        }
      }
    } catch (err) {
      showToast('Error al guardar frecuencia de pago', 'error');
    } finally {
      setGuardandoFrecuenciaPago(false);
    }
  };

  const guardarPorcentajeBarbero = async (barberoId, porcentaje) => {
    setGuardandoPorcentajeId(barberoId);
    try {
      const resp = await fetch(`${API_URL}/admin_api.php?action=update_porcentaje_barbero`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barbero_id: barberoId, porcentaje_comision: Number(porcentaje) })
      });
      const data = await resp.json();
      if (data.status === 'success') {
        await cargarEquipo();
        await cargarLiquidaciones(liqFechaInicio, liqFechaFin, liqBarberoId);
        showToast(`¡Porcentaje de barbero guardado en ${porcentaje}%! Liquidaciones recalculadas.`, 'success');
      } else {
        showToast(data.message || 'Error guardando porcentaje.', 'error');
      }
    } catch (e) {
      showToast('Error de conexión al guardar porcentaje.', 'error');
    } finally {
      setGuardandoPorcentajeId(null);
    }
  };

  const cargarLiquidaciones = async (
    inicioParam,
    finParam,
    barberoParam
  ) => {
    const rawInicio = (inicioParam !== undefined && inicioParam !== null && inicioParam !== '') ? inicioParam : (liqFechaInicio || liqFiltrosRef.current?.inicio || formatDateYMD(new Date(new Date().setDate(1))));
    const rawFin = (finParam !== undefined && finParam !== null && finParam !== '') ? finParam : (liqFechaFin || liqFiltrosRef.current?.fin || formatDateYMD(new Date()));
    const baseYmd = isFechaValida(hoyStr) ? hoyStr : formatDateYMD(new Date());
    const [by, bm] = baseYmd.split('-').map(Number);
    const inicio = isFechaValida(rawInicio) ? rawInicio : (isFechaValida(liqFiltrosRef.current?.inicio) ? liqFiltrosRef.current.inicio : `${by}-${String(bm).padStart(2, '0')}-01`);
    const fin = isFechaValida(rawFin) ? rawFin : (isFechaValida(liqFiltrosRef.current?.fin) ? liqFiltrosRef.current.fin : formatDateYMD(new Date(by, bm, 0, 12, 0, 0)));
    const barbero = (barberoParam !== undefined && barberoParam !== null) ? barberoParam : (liqBarberoId || liqFiltrosRef.current?.barbero || 'todos');

    // Sincronizar estados locales inmediatamente
    setLiqFechaInicio(inicio);
    setLiqFechaFin(fin);
    setLiqBarberoId(barbero);
    liqFiltrosRef.current = { inicio, fin, barbero };

    // Cancelar cualquier petición previa en curso
    if (liqAbortControllerRef.current) {
      try { liqAbortControllerRef.current.abort(); } catch (e) {}
    }
    const controller = new AbortController();
    liqAbortControllerRef.current = controller;
    const reqId = ++liqReqIdRef.current;

    setLoadingLiquidacion(true);
    try {
      const res = await fetch(
        `${API_URL}/admin_api.php?action=get_liquidacion_barberos&inicio=${encodeURIComponent(inicio)}&fin=${encodeURIComponent(fin)}&barbero_id=${encodeURIComponent(barbero)}`,
        { signal: controller.signal }
      );
      if (res.ok) {
        const data = await res.json();
        if (liqReqIdRef.current === reqId) {
          setLiquidacionData(data);
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error("Error cargando liquidaciones:", err);
      }
    } finally {
      if (liqReqIdRef.current === reqId) {
        setLoadingLiquidacion(false);
      }
    }
  };

  const abrirModalPago = (barbero) => {
    const periodoIni = liquidacionData?.rango?.inicio || liqFechaInicio;
    const periodoFin = liquidacionData?.rango?.fin || liqFechaFin;
    const yaPagado = !!barbero.pago_info;
    
    setPagoModalData({
      trabajador_id: barbero.barbero_id,
      barbero_nombre: barbero.barbero_nombre,
      periodo_inicio: periodoIni,
      periodo_fin: periodoFin,
      monto: yaPagado ? Number(barbero.pago_info.monto) : Number(barbero.total_comision_barbero),
      comision_calculada: Number(barbero.total_comision_barbero),
      total_cortes: barbero.total_cortes,
      dias_trabajados: barbero.dias_trabajados,
      total_bruto: Number(barbero.total_bruto || 0),
      total_ganancia_tienda: Number(barbero.total_ganancia_tienda || 0),
      detalle_dias: barbero.detalle_dias || [],
      fecha_pago: yaPagado ? barbero.pago_info.fecha_pago : (hoyStr || formatDateYMD(new Date())),
      metodo_pago: yaPagado ? barbero.pago_info.metodo_pago : 'Transferencia',
      numero_comprobante: yaPagado ? (barbero.pago_info.numero_comprobante || '') : '',
      notas: yaPagado ? (barbero.pago_info.notas || '') : '',
      pago_id: yaPagado ? barbero.pago_info.id : null,
      es_edicion: yaPagado
    });
  };

  const handleGuardarPago = async (e, autoPrint = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!pagoModalData) return;
    if (!isFechaValida(pagoModalData.fecha_pago) || !isFechaValida(pagoModalData.periodo_inicio) || !isFechaValida(pagoModalData.periodo_fin)) {
      showToast('⚠️ Verifica que el período y la fecha de pago tengan un año válido (2024 - 2035).', 'error');
      return;
    }
    setGuardandoPago(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=registrar_pago_trabajador`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pagoModalData)
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast(data.message || 'Pago registrado exitosamente', 'success');

        if (autoPrint) {
          try {
            printLiquidacionTicket({
              barberoNombre: pagoModalData.barbero_nombre,
              periodoInicio: pagoModalData.periodo_inicio,
              periodoFin: pagoModalData.periodo_fin,
              fechaPago: pagoModalData.fecha_pago,
              totalCortes: pagoModalData.total_cortes,
              diasTrabajados: pagoModalData.dias_trabajados,
              totalBruto: pagoModalData.total_bruto,
              comisionMonto: pagoModalData.monto,
              gananciaTienda: pagoModalData.total_ganancia_tienda,
              metodoPago: pagoModalData.metodo_pago,
              numeroComprobante: pagoModalData.numero_comprobante,
              notas: pagoModalData.notas,
              detalleDias: pagoModalData.detalle_dias
            });
          } catch (ePrint) {
            console.warn("Error al imprimir ticket de liquidación:", ePrint);
          }
        }

        setPagoModalData(null);
        cargarLiquidaciones(liqFechaInicio, liqFechaFin, liqBarberoId);
        if (historialPagosModal) {
          cargarHistorialPagos(filtroHistorialBarbero);
        }
      } else {
        showToast(data.message || 'Error al registrar pago', 'error');
      }
    } catch (err) {
      showToast('Error de conexión al registrar pago', 'error');
    } finally {
      setGuardandoPago(false);
    }
  };

  const handleEliminarPago = async (pago_id) => {
    if (!window.confirm("¿Estás seguro de anular y eliminar este registro de pago? La comisión volverá a figurar como Pendiente de Pago.")) return;
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=eliminar_pago_trabajador`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pago_id })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast('Registro de pago eliminado con éxito', 'success');
        setPagoModalData(null);
        cargarLiquidaciones(liqFechaInicio, liqFechaFin, liqBarberoId);
        if (historialPagosModal) {
          cargarHistorialPagos(filtroHistorialBarbero);
        }
      } else {
        showToast(data.message || 'Error al eliminar pago', 'error');
      }
    } catch (err) {
      showToast('Error de conexión al eliminar pago', 'error');
    }
  };

  const abrirHistorialPagos = (barbero_id = 'todos') => {
    setFiltroHistorialBarbero(barbero_id);
    setHistorialPagosModal(true);
    cargarHistorialPagos(barbero_id);
  };

  const cargarHistorialPagos = async (barbero_id = filtroHistorialBarbero) => {
    setLoadingHistorialPagos(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=get_historial_pagos_trabajadores&trabajador_id=${barbero_id}`);
      const data = await res.json();
      setHistorialPagosData(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error cargando historial de pagos:", err);
    } finally {
      setLoadingHistorialPagos(false);
    }
  };

  const cargarPedidosAdmin = async () => {
    const res = await fetch(`${API_URL}/admin_api.php?action=get_pedidos_admin`);
    setPedidosAdmin(await res.json());
  };

  const cambiarEstadoPedido = async (id, estado) => {
    // Actualización optimista inmediata en la UI
    setPedidosAdmin(prev => prev.map(p => p.id === id ? { ...p, estado } : p));
    if (ticketDetalleModal && ticketDetalleModal.id === id) {
      setTicketDetalleModal(prev => ({ ...prev, estado }));
    }

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=update_pedido_estado`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id, estado})
      });
      const data = await res.json();
      if (data.status !== 'success') {
        alert("Atención: " + (data.message || "No se pudo actualizar el estado"));
      }
      await cargarPedidosAdmin();
      cargarDashboard();
    } catch (err) {
      console.error("Error al actualizar estado del ticket:", err);
      cargarPedidosAdmin();
    }
  };

  const handleEliminarVentaCaja = async (v, accion = 'eliminar') => {
    if (!v || !v.id) return;
    const esProducto = v.tipo === 'producto';
    const folioTexto = v.folio || `LR-${String(v.id).padStart(4, '0')}`;
    const clienteTexto = v.cliente || 'Cliente Mostrador';
    
    const confirmMsg = esProducto
      ? `¿Estás seguro de ELIMINAR la venta ${folioTexto} (${clienteTexto})?\n\n⚠️ Los productos vendidos se reintegrarán automáticamente al inventario/stock y se eliminará el registro de la caja.`
      : `¿Estás seguro de ELIMINAR / ANULAR el cobro ${folioTexto} (${clienteTexto})?\n\n⚠️ Esta acción anulará el cobro en caja.`;

    if (!window.confirm(confirmMsg)) return;

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=eliminar_venta_caja`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: v.id, tipo: v.tipo || 'producto', accion })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast(data.message || 'Venta eliminada y stock reintegrado con éxito', 'success');
        if (ticketDetalleModal && ticketDetalleModal.id === v.id) {
          setTicketDetalleModal(null);
        }
        await cargarCaja();
        await cargarDashboard();
        await cargarPedidosAdmin();
      } else {
        showToast(data.message || 'Error al eliminar la venta', 'error');
      }
    } catch (err) {
      console.error("Error al eliminar venta:", err);
      showToast('Error de conexión al eliminar la venta', 'error');
    }
  };

  const cargarDashboard = async () => {
    try {
      const resM = await fetch(`${API_URL}/admin_api.php?action=get_dashboard_metrics`);
      const dataM = await resM.json();
      if (dataM && typeof dataM === 'object') setMetrics(dataM);

      const resC = await fetch(`${API_URL}/admin_api.php?action=get_todas_citas`);
      const dataC = await resC.json();
      if (Array.isArray(dataC)) setCitasCalendario(dataC);

      const resCRM = await fetch(`${API_URL}/admin_api.php?action=get_crm_clientes`);
      const dataCRM = await resCRM.json();
      if (Array.isArray(dataCRM)) setCrmClientes(dataCRM);

      const resChart = await fetch(`${API_URL}/admin_api.php?action=get_chart_data`);
      const dataChart = await resChart.json();
      if (Array.isArray(dataChart)) {
        setChartData(dataChart);
      }
    } catch (e) {
      console.error("Error cargando dashboard:", e);
    }
  };

  const cargarCaja = async () => {
    try {
      cargarBodega(); // Asegurar catálogo listo en caja
      const res = await fetch(`${API_URL}/admin_api.php?action=get_citas_por_cobrar`);
      setCitasCaja(await res.json());
      
      const resEstado = await fetch(`${API_URL}/admin_api.php?action=get_estado_caja`);
      const dataEstado = await resEstado.json();
      setEstadoCaja(dataEstado.estado);
      setDatosCaja(dataEstado);
      if (dataEstado.porcentaje_barbero !== undefined && dataEstado.porcentaje_tienda !== undefined) {
        setComisionesConfig({
          porcentaje_barbero: Number(dataEstado.porcentaje_barbero),
          porcentaje_tienda: Number(dataEstado.porcentaje_tienda)
        });
      }

      const resVentas = await fetch(`${API_URL}/admin_api.php?action=get_ventas_caja_hoy`);
      const dataVentas = await resVentas.json();
      setVentasCajaHoy(Array.isArray(dataVentas) ? dataVentas : []);

      const resFreq = await fetch(`${API_URL}/admin_api.php?action=get_pago_config`);
      const dataFreq = await resFreq.json();
      if (dataFreq.frecuencia_pago_barberos) {
        setFrecuenciaPagoConfig(dataFreq.frecuencia_pago_barberos);
      }
    } catch (e) {
      console.error("Error cargando caja:", e);
    }
  };

  const getStartOfWeekDate = (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d, 12, 0, 0);
    const day = dateObj.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const monday = new Date(dateObj);
    monday.setDate(dateObj.getDate() + diff);
    return monday;
  };

  const toYMD = (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const cargarCalendario = async (fecha = fechaCalendario, vista = vistaCalendario) => {
    let start_date = fecha;
    let end_date = fecha;
    const [y, m, d] = fecha.split('-').map(Number);

    if (vista === 'semana') {
      const startOfWeek = getStartOfWeekDate(fecha);
      const endOfWeek = new Date(startOfWeek);
      endOfWeek.setDate(startOfWeek.getDate() + 6);
      start_date = toYMD(startOfWeek);
      end_date = toYMD(endOfWeek);
    } else if (vista === 'mes') {
      const startOfMonth = new Date(y, m - 1, 1, 12, 0, 0);
      const endOfMonth = new Date(y, m, 0, 12, 0, 0);
      start_date = toYMD(startOfMonth);
      end_date = toYMD(endOfMonth);
    }

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=get_todas_citas&start_date=${start_date}&end_date=${end_date}`);
      const data = await res.json();
      setCitasCalendario(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("Error cargando citas calendario:", e);
    }
  };

  const cambiarPeriodoCalendario = (direccion) => {
    const [y, m, d] = fechaCalendario.split('-').map(Number);
    const current = new Date(y, m - 1, d, 12, 0, 0);
    if (vistaCalendario === 'dia') {
      current.setDate(current.getDate() + direccion);
    } else if (vistaCalendario === 'semana') {
      current.setDate(current.getDate() + (direccion * 7));
    } else if (vistaCalendario === 'mes') {
      current.setMonth(current.getMonth() + direccion);
    }
    const nueva = toYMD(current);
    setFechaCalendario(nueva);
    cargarCalendario(nueva, vistaCalendario);
  };

  const irAHoy = () => {
    const hoy = hoyStr || toYMD(new Date());
    setFechaCalendario(hoy);
    cargarCalendario(hoy, vistaCalendario);
  };

  const handleAbrirCaja = async (e) => {
    e.preventDefault();
    await fetch(`${API_URL}/admin_api.php?action=abrir_caja`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ efectivo_inicial: efectivoInicialForm || 0 })
    });
    setShowAbrirCaja(false);
    cargarCaja();
  };

  const handleCerrarCaja = async () => {
    await fetch(`${API_URL}/admin_api.php?action=cerrar_caja`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ total_ingresos: datosCaja?.ingresos?.Total || 0 })
    });
    setShowCerrarCaja(false);
    cargarCaja();
  };

  const handleReabrirCaja = async () => {
    if(!window.confirm("¿Estás seguro de reabrir la caja de hoy?")) return;
    await fetch(`${API_URL}/admin_api.php?action=reabrir_caja`, { method: 'POST' });
    cargarCaja();
  };

  const handleCobrarCaja = async (cita_id, subtotal, descuento, metodo_pago, decant_producto_id = null) => {
    try {
      const res = await fetch(`${API_URL}/api.php?action=finalizar_cita`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cita_id, subtotal, descuento, metodo_pago, decant_producto_id })
      });
      const data = await res.json();
      if (data.status === 'success') {
        setCobroActivo(null);
        cargarCalendario();
        cargarCaja();
        cargarDashboard();
        cargarBodega(); // Refrescar stock de decants si se usó
        cargarCRM();
        showToast('Cobro finalizado con éxito.', 'success');
      } else {
        showToast(data.error || data.message || 'Error al procesar cobro', 'error');
      }
    } catch (err) {
      console.error("Error al procesar cobro:", err);
      showToast('Error de conexión al procesar cobro', 'error');
    }
  };

  const abrirModalVentaCatalogo = () => {
    cargarBodega();
    setVentaCatalogoForm({
      rut: '',
      nombre: '',
      telefono: '',
      email: '',
      cliente_id: null,
      metodo_pago: 'Efectivo',
      descuento: 0
    });
    setSugerenciasVentaRut([]);
    setShowDropdownVentaRut(false);
    setClienteVentaEncontrado(null);
    setBuscandoClienteVenta(false);
    setCarritoVenta([]);
    setCatVentaFiltro('todas');
    setBusquedaProdVenta('');
    setImprimirBoletaVenta(true);
    setShowVentaCatalogoModal(true);
  };

  const buscarClienteVenta = async (rawVal) => {
    const qTrim = (rawVal || '').trim();
    if (qTrim.length >= 2) {
      setBuscandoClienteVenta(true);
      try {
        const resp = await fetch(`${API_URL}/api.php?action=search_clientes&q=${encodeURIComponent(qTrim)}`);
        const data = await resp.json();
        if (Array.isArray(data) && data.length > 0) {
          setSugerenciasVentaRut(data);
          setShowDropdownVentaRut(true);

          const exact = data.find(c => (c.nombre || '').trim().toLowerCase() === qTrim.toLowerCase());
          if (exact) {
            setClienteVentaEncontrado(exact);
            setVentaCatalogoForm(prev => ({
              ...prev,
              rut: exact.rut || prev.rut,
              nombre: exact.nombre || prev.nombre,
              telefono: exact.telefono || prev.telefono || '',
              email: exact.email || prev.email || '',
              cliente_id: exact.id
            }));
          } else {
            setClienteVentaEncontrado(null);
            setVentaCatalogoForm(prev => ({ ...prev, cliente_id: null }));
          }
        } else {
          setSugerenciasVentaRut([]);
          setShowDropdownVentaRut(false);
          setClienteVentaEncontrado(null);
          setVentaCatalogoForm(prev => ({ ...prev, cliente_id: null }));
        }
      } catch (err) {
        console.error("Error buscando cliente:", err);
        setSugerenciasVentaRut([]);
      } finally {
        setBuscandoClienteVenta(false);
      }
    } else {
      setSugerenciasVentaRut([]);
      setShowDropdownVentaRut(false);
      setClienteVentaEncontrado(null);
      setVentaCatalogoForm(prev => ({ ...prev, cliente_id: null }));
    }
  };

  const handleNombreChangeVenta = (rawVal) => {
    setVentaCatalogoForm(prev => ({ ...prev, nombre: rawVal }));
    buscarClienteVenta(rawVal);
  };

  const handleRutChangeVenta = (rawVal) => {
    setVentaCatalogoForm(prev => ({ ...prev, nombre: rawVal }));
    buscarClienteVenta(rawVal);
  };

  const seleccionarSugerenciaVenta = (cli) => {
    setVentaCatalogoForm(prev => ({
      ...prev,
      rut: cli.rut || '',
      nombre: cli.nombre || '',
      telefono: cli.telefono || '',
      email: cli.email || '',
      cliente_id: cli.id
    }));
    setClienteVentaEncontrado(cli);
    setSugerenciasVentaRut([]);
    setShowDropdownVentaRut(false);
  };

  const setClienteMostradorVenta = () => {
    setVentaCatalogoForm(prev => ({
      ...prev,
      rut: '',
      nombre: 'Cliente Mostrador',
      telefono: '',
      email: 'mostrador@laromana.cl',
      cliente_id: null
    }));
    setClienteVentaEncontrado({ nombre: 'Cliente Mostrador' });
    setSugerenciasVentaRut([]);
    setShowDropdownVentaRut(false);
  };

  const agregarAlCarritoVenta = (prod) => {
    const stockDisp = Number(prod.stock) || 0;
    if (stockDisp <= 0) {
      showToast(`El producto "${prod.nombre}" no tiene stock disponible.`, 'error');
      return;
    }

    const precioNum = parseFloat(String(prod.precio).replace(/[^0-9.-]+/g, '')) || 0;

    setCarritoVenta(prev => {
      const idx = prev.findIndex(item => item.id === prod.id);
      if (idx !== -1) {
        const actual = prev[idx];
        if (actual.cantidad >= stockDisp) {
          showToast(`No puedes agregar más unidades. Stock disponible: ${stockDisp}`, 'error');
          return prev;
        }
        const updated = [...prev];
        updated[idx] = { ...actual, cantidad: actual.cantidad + 1, precio: precioNum || actual.precio };
        return updated;
      } else {
        return [...prev, {
          id: prod.id,
          nombre: prod.nombre,
          precio: precioNum,
          stock: stockDisp,
          imagen_url: prod.imagen_url,
          categoria_nombre: prod.categoria_nombre,
          cantidad: 1
        }];
      }
    });
  };

  const modificarCantidadCarritoVenta = (prodId, delta) => {
    setCarritoVenta(prev => {
      return prev.map(item => {
        if (item.id === prodId) {
          const nuevaCant = item.cantidad + delta;
          if (nuevaCant <= 0) return null;
          if (nuevaCant > item.stock) {
            showToast(`Límite de stock alcanzado (${item.stock} disponibles).`, 'error');
            return item;
          }
          return { ...item, cantidad: nuevaCant };
        }
        return item;
      }).filter(Boolean);
    });
  };

  const eliminarDelCarritoVenta = (prodId) => {
    setCarritoVenta(prev => prev.filter(item => item.id !== prodId));
  };

  const handleConfirmarVentaCatalogo = async (imprimirBoleta = true) => {
    if (carritoVenta.length === 0) {
      showToast('Por favor agrega al menos un producto al carrito antes de cobrar', 'error');
      return;
    }

    const rutClienteFinal = ventaCatalogoForm.rut.trim() || '11.111.111-1';
    const nombreClienteFinal = ventaCatalogoForm.nombre.trim() || (ventaCatalogoForm.rut.trim() ? `Cliente ${ventaCatalogoForm.rut.trim()}` : 'Cliente Mostrador');

    const subtotalCalc = carritoVenta.reduce((sum, it) => {
      const p = parseFloat(String(it.precio).replace(/[^0-9.-]+/g, '')) || 0;
      const c = parseInt(it.cantidad, 10) || 1;
      return sum + (p * c);
    }, 0);
    const descCalc = Math.min(subtotalCalc, Math.max(0, parseFloat(String(ventaCatalogoForm.descuento).replace(/[^0-9.-]+/g, '')) || 0));
    const totalCalc = Math.max(0, subtotalCalc - descCalc);

    const payload = {
      cliente_id: ventaCatalogoForm.cliente_id,
      rut: rutClienteFinal,
      nombre: nombreClienteFinal,
      telefono: ventaCatalogoForm.telefono.trim(),
      email: ventaCatalogoForm.email.trim(),
      carrito: carritoVenta.map(it => ({
        id: it.id,
        nombre: it.nombre,
        precio: parseFloat(String(it.precio).replace(/[^0-9.-]+/g, '')) || 0,
        cantidad: parseInt(it.cantidad, 10) || 1
      })),
      subtotal: subtotalCalc,
      descuento: descCalc,
      total: totalCalc,
      metodo_pago: ventaCatalogoForm.metodo_pago || 'Efectivo',
      estado: 'Pagado'
    };

    setGuardandoVentaCatalogo(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=venta_directa_caja`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (data.status === 'success') {
        showToast(`✅ Venta ${data.folio || ''} registrada ($${totalCalc.toLocaleString('es-CL')} • ${payload.metodo_pago})`, 'success');

        if (imprimirBoleta) {
          printThermalTicket({
            tipo: 'producto',
            folio: data.folio || `LR-VTA-${String(data.pedido_id).padStart(4, '0')}`,
            fecha: new Date(),
            cliente: data.cliente_nombre || payload.nombre,
            rut: data.cliente_rut || payload.rut,
            telefono: data.cliente_telefono || payload.telefono,
            barbero: 'Caja Principal / Mostrador',
            items: carritoVenta.map(it => ({
              nombre: it.nombre,
              cantidad: parseInt(it.cantidad, 10) || 1,
              precio: parseFloat(String(it.precio).replace(/[^0-9.-]+/g, '')) || 0,
              subtotal: (parseFloat(String(it.precio).replace(/[^0-9.-]+/g, '')) || 0) * (parseInt(it.cantidad, 10) || 1)
            })),
            subtotal: subtotalCalc,
            descuento: descCalc,
            total: totalCalc,
            metodoPago: payload.metodo_pago,
            estado: 'PAGADO',
            notas: 'Venta Directa de Mostrador / Catálogo'
          });
        }

        setShowVentaCatalogoModal(false);
        setCarritoVenta([]);
        setVentaCatalogoForm({
          rut: '',
          nombre: '',
          telefono: '',
          email: '',
          cliente_id: null,
          metodo_pago: 'Efectivo',
          descuento: 0
        });

        cargarCaja();
        cargarBodega();
        cargarDashboard();
        cargarPedidosAdmin();
        cargarCRM();
      } else {
        showToast(data.message || 'Error al procesar la venta', 'error');
      }
    } catch (e) {
      showToast('Error de red al procesar venta', 'error');
    } finally {
      setGuardandoVentaCatalogo(false);
    }
  };

  const abrirHistorialCRM = async (cliente) => {
    setHistorialCRMActivo(cliente);
    const res = await fetch(`${API_URL}/admin_api.php?action=get_historial_cliente&cliente_id=${cliente.id}`);
    const data = await res.json();
    setHistorialData(data);
  };

  const handleEntregarPremio = async (e) => {
    if (e) e.preventDefault();
    const targetClienteId = clientePremio?.id || clientePremio?.cliente_id;
    if (!targetClienteId) {
      showToast('Cliente no especificado', 'error');
      return;
    }

    let nombreRegalo = '';
    let prodId = null;

    if (premioModalTipo === 'decant') {
      nombreRegalo = premioDecantRapido || 'Decant Creed Aventus 10ml';
    } else if (premioModalTipo === 'producto') {
      if (!premioProductoId) {
        showToast('Por favor selecciona un producto del inventario', 'error');
        return;
      }
      prodId = premioProductoId;
      const foundProd = (productos || []).find(p => String(p.id) === String(premioProductoId));
      if (foundProd) nombreRegalo = foundProd.nombre;
      else nombreRegalo = 'Producto de Inventario';
    } else {
      if (!premioPersonalizadoTexto.trim()) {
        showToast('Por favor escribe el detalle del regalo', 'error');
        return;
      }
      nombreRegalo = premioPersonalizadoTexto.trim();
    }

    setIsSubmittingPremio(true);
    try {
      const payload = {
        cliente_id: targetClienteId,
        producto_id: prodId,
        premio_personalizado: nombreRegalo,
        aroma_decant: nombreRegalo
      };

      const res = await fetch(`${API_URL}/admin_api.php?action=entregar_premio_crm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      
      if (data.status === 'success') {
        showToast(data.message || `🎁 Regalo "${nombreRegalo}" entregado exitosamente`, 'success');
        setShowPremioModal(false);
        setClientePremio(null);
        setPremioProductoId('');
        setPremioPersonalizadoTexto('');
        setPremioDecantRapido('Decant Creed Aventus 10ml');
        cargarCRM();
        cargarBodega();
      } else {
        showToast(data.message || data.error || 'Error al entregar premio', 'error');
      }
    } catch (err) {
      console.error('Error al entregar premio:', err);
      showToast('Error de conexión al entregar regalo', 'error');
    } finally {
      setIsSubmittingPremio(false);
    }
  };

  const cargarCRM = async () => {
    try {
      const [resCRM, resConf] = await Promise.all([
        fetch(`${API_URL}/admin_api.php?action=get_crm_clientes`),
        fetch(`${API_URL}/admin_api.php?action=get_crm_config`)
      ]);
      const data = await resCRM.json();
      const conf = await resConf.json();
      setCrmClientes(Array.isArray(data) ? data : []);
      if (conf?.meta_cortes_premio) {
        setMetaCortesPremio(Number(conf.meta_cortes_premio));
      }
    } catch (err) {
      console.error("Error cargando CRM:", err);
    }
  };

  const handleGuardarMetaCortes = async (nuevaMeta) => {
    const num = Math.max(1, parseInt(nuevaMeta) || 3);
    setGuardandoMeta(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=set_crm_config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meta_cortes_premio: num })
      });
      const data = await res.json();
      if (data.status === 'success') {
        setMetaCortesPremio(num);
        showToast(`Meta de fidelización actualizada: Regalo cada ${num} cortes`, 'success');
        cargarCRM();
      } else {
        showToast('Error al actualizar meta de fidelización', 'error');
      }
    } catch (err) {
      showToast('Error de conexión', 'error');
    } finally {
      setGuardandoMeta(false);
    }
  };

  const handleCrearCliente = async (e) => {
    e.preventDefault();
    if (!nuevoClienteForm.nombre || !nuevoClienteForm.nombre.trim()) {
      showToast('El Nombre y Apellido es obligatorio', 'error');
      return;
    }
    setGuardandoCliente(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=crear_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nuevoClienteForm)
      });
      const text = await res.text();
      let data = {};
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        showToast('Respuesta del servidor: ' + text.slice(0, 120), 'error');
        return;
      }

      if (data.status === 'success') {
        showToast(data.message || 'Cliente registrado con éxito', 'success');
        setShowNuevoClienteModal(false);
        setNuevoClienteForm({ rut: '', nombre: '', email: '', telefono: '', cortes_acumulados: 0, notas_crm: '', password: '123456' });
        cargarCRM();
      } else {
        showToast(data.message || data.error || 'Error al crear cliente', 'error');
      }
    } catch (err) {
      showToast('Error de conexión: ' + (err.message || 'No se pudo contactar al servidor'), 'error');
    } finally {
      setGuardandoCliente(false);
    }
  };

  const abrirEditarCliente = (cli) => {
    setClienteAEditar({
      id: cli.id,
      rut: cli.rut || '',
      nombre: cli.nombre || '',
      email: cli.email || '',
      telefono: cli.telefono || '',
      cortes_acumulados: parseInt(cli.cortes_acumulados) || 0,
      notas_crm: cli.notas_crm || ''
    });
    setShowEditarClienteModal(true);
  };

  const handleGuardarEditarCliente = async (e) => {
    e.preventDefault();
    if (!clienteAEditar || !clienteAEditar.id || !clienteAEditar.nombre) {
      showToast('El Nombre del cliente es obligatorio', 'error');
      return;
    }
    setGuardandoEditarCliente(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=actualizar_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(clienteAEditar)
      });
      const text = await res.text();
      let data = {};
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        showToast('Respuesta del servidor: ' + text.slice(0, 120), 'error');
        return;
      }

      if (data.status === 'success') {
        showToast(data.message || 'Ficha y cortes del cliente actualizados', 'success');
        setCrmClientes(prev => prev.map(c => c.id === clienteAEditar.id ? { ...c, ...clienteAEditar } : c));
        setShowEditarClienteModal(false);
        setClienteAEditar(null);
      } else {
        showToast(data.message || data.error || 'Error al actualizar cliente', 'error');
      }
    } catch (err) {
      showToast('Error de conexión: ' + (err.message || 'No se pudo contactar al servidor'), 'error');
    } finally {
      setGuardandoEditarCliente(false);
    }
  };

  const handleEliminarCliente = async (cliente) => {
    if (!cliente || !cliente.id) return;
    setEliminandoCliente(true);
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=eliminar_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cliente_id: cliente.id })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast(data.message || `Cliente "${cliente.nombre}" eliminado correctamente`, 'success');
        setCrmClientes(prev => prev.filter(c => c.id !== cliente.id));
        setClienteAEliminar(null);
        setShowEditarClienteModal(false);
        setClienteAEditar(null);
      } else {
        showToast(data.message || data.error || 'Error al eliminar cliente', 'error');
      }
    } catch (err) {
      showToast('Error de conexión al eliminar cliente', 'error');
    } finally {
      setEliminandoCliente(false);
    }
  };

  const handleAjustarCortesRapido = async (e, cliente, delta) => {
    if (e) {
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    const clienteId = typeof cliente === 'object' ? cliente.id : cliente;
    const clienteActual = crmClientes.find(c => c.id === clienteId);
    const clienteNombre = typeof cliente === 'object' ? cliente.nombre : (clienteActual?.nombre || 'Cliente');
    const cortesPrevios = Number(clienteActual?.cortes_acumulados || 0);
    const nuevoValor = Math.max(0, cortesPrevios + delta);

    // Actualización inmediata del estado local para no recargar ni mover la pantalla
    setCrmClientes(prev => prev.map(c => c.id === clienteId ? { ...c, cortes_acumulados: nuevoValor } : c));

    // Toast de confirmación claro y en tiempo real
    const meta = metaCortesPremio || 3;
    if (delta > 0) {
      showToast(`⭐ +1 corte sumado a ${clienteNombre} (${nuevoValor}/${meta})`, 'success');
    } else {
      showToast(`✂️ -1 corte restado a ${clienteNombre} (${nuevoValor}/${meta})`, 'info');
    }

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=ajustar_cortes_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cliente_id: clienteId, delta: delta })
      });
      const data = await res.json();
      if (data.status === 'success' && data.cortes_acumulados !== undefined) {
        setCrmClientes(prev => prev.map(c => c.id === clienteId ? { ...c, cortes_acumulados: Number(data.cortes_acumulados) } : c));
      } else if (data.status !== 'success') {
        setCrmClientes(prev => prev.map(c => c.id === clienteId ? { ...c, cortes_acumulados: cortesPrevios } : c));
        showToast(data.message || 'Error al ajustar cortes en el servidor', 'error');
      }
    } catch (err) {
      setCrmClientes(prev => prev.map(c => c.id === clienteId ? { ...c, cortes_acumulados: cortesPrevios } : c));
      showToast('Error de conexión al ajustar cortes', 'error');
    }
  };

  const abrirModalNuevaCita = async (fecha = fechaCalendario, hora = '10:00', trabajador_id = '') => {
    let barbs = trabajadores;
    if (!barbs || barbs.length === 0) {
      try {
        const res = await fetch(`${API_URL}/admin_api.php?action=get_trabajadores`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            barbs = data;
            setTrabajadores(data);
          }
        }
      } catch (err) {}
    }

    const hoyActual = toYMD(new Date());
    const fechaFinal = fecha || fechaCalendario || hoyActual;
    const esPasado = fechaFinal < hoyActual;
    const barberoSeleccionado = trabajador_id || (barbs && barbs.length > 0 ? barbs[0].id : '');

    setNuevaCitaForm({
      fecha: fechaFinal,
      rut: '',
      nombre: '',
      telefono: '',
      hora: hora || '10:00',
      trabajador_id: barberoSeleccionado,
      servicio_id: servicios[0]?.id || '',
      monto: servicios[0]?.precio || 14000,
      marcar_pagada: esPasado,
      metodo_pago: 'Efectivo',
      descuento: 0
    });
    setSugerenciasCitaRut([]);
    setShowDropdownCitaRut(false);
    setClienteCitaEncontrado(null);
    setBuscandoClienteCita(false);
    setShowModalCita(true);
  };

  const buscarClientesCita = async (query, sourceField) => {
    const qTrim = (query || '').trim();
    if (qTrim.length < 2) {
      setSugerenciasCitaRut([]);
      setShowDropdownCitaRut(false);
      return;
    }
    setBuscandoClienteCita(true);
    try {
      const resp = await fetch(`${API_URL}/api.php?action=search_clientes&q=${encodeURIComponent(qTrim)}`);
      const data = await resp.json();
      if (Array.isArray(data) && data.length > 0) {
        setSugerenciasCitaRut(data);
        setShowDropdownCitaRut(true);

        if (sourceField === 'rut') {
          const clean = qTrim.replace(/[^0-9kK]/g, '').toUpperCase();
          const exact = data.find(c => (c.rut || '').replace(/[^0-9kK]/gi, '').toUpperCase() === clean);
          if (exact) {
            setClienteCitaEncontrado(exact);
            setNuevaCitaForm(prev => ({
              ...prev,
              rut: exact.rut || prev.rut,
              nombre: exact.nombre && !exact.nombre.startsWith('Cliente ') ? exact.nombre : prev.nombre,
              telefono: exact.telefono || prev.telefono || '',
              cliente_id: exact.id
            }));
          }
        }
        if (sourceField === 'nombre') {
          const exactName = data.find(c => (c.nombre || '').trim().toLowerCase() === qTrim.toLowerCase());
          if (exactName) {
            setClienteCitaEncontrado(exactName);
            setNuevaCitaForm(prev => ({
              ...prev,
              rut: exactName.rut || prev.rut,
              nombre: exactName.nombre,
              telefono: exactName.telefono || prev.telefono || '',
              cliente_id: exactName.id
            }));
          }
        }
      } else {
        setSugerenciasCitaRut([]);
        setShowDropdownCitaRut(false);
        setClienteCitaEncontrado(null);
      }
    } catch (err) {
      console.error("Error buscando cliente:", err);
      setSugerenciasCitaRut([]);
      setShowDropdownCitaRut(false);
    } finally {
      setBuscandoClienteCita(false);
    }
  };

  const handleRutChangeCita = (rawVal) => {
    const formatted = formatRut(rawVal);
    setNuevaCitaForm(prev => ({ ...prev, rut: formatted }));
    buscarClientesCita(rawVal, 'rut');
  };

  const handleNombreChangeCita = (rawVal) => {
    setNuevaCitaForm(prev => ({ ...prev, nombre: rawVal }));
    buscarClientesCita(rawVal, 'nombre');
  };

  const seleccionarSugerenciaCita = (cli) => {
    setNuevaCitaForm(prev => ({
      ...prev,
      rut: cli.rut || prev.rut,
      nombre: cli.nombre || prev.nombre,
      telefono: cli.telefono || prev.telefono || '',
      cliente_id: cli.id
    }));
    setClienteCitaEncontrado(cli);
    setSugerenciasCitaRut([]);
    setShowDropdownCitaRut(false);
  };

  const handleGuardarNombreClienteModal = async () => {
    if (!nuevoNombreClienteModal?.trim()) {
      showToast("Ingresa un nombre válido.", "error");
      return;
    }
    const nomTrim = nuevoNombreClienteModal.trim();
    const clienteId = citaDetalleModal?.cliente_id;
    if (!clienteId) {
      showToast("No se encontró el ID del cliente.", "error");
      return;
    }
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=actualizar_nombre_cliente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_id: clienteId,
          nombre: nomTrim
        })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast("¡Nombre del cliente actualizado con éxito!", "success");
        setCitaDetalleModal(prev => prev ? ({ ...prev, cliente: nomTrim }) : null);
        setEditandoClienteModal(false);
        setCitasCalendario(prev => prev.map(c => (c.id === citaDetalleModal?.id || c.cliente_id === clienteId) ? { ...c, cliente: nomTrim } : c));
        cargarCitasCalendario();
      } else {
        showToast(data.message || "Error al actualizar nombre", "error");
      }
    } catch (e) {
      showToast("Error de conexión al actualizar", "error");
    }
  };

  const handleAgendarCita = async (e, abrirCobroInmediato = false) => {
    if (e && e.preventDefault) e.preventDefault();
    const barberoIdFinal = nuevaCitaForm.trabajador_id || (trabajadores[0]?.id || '');
    if (!nuevaCitaForm.nombre || !nuevaCitaForm.nombre.trim() || !barberoIdFinal) {
        showToast("El Nombre y Apellido del cliente y el barbero son obligatorios.", "error");
        return;
    }
    
    const fechaUso = nuevaCitaForm.fecha || fechaCalendario;
    const hoyActual = toYMD(new Date());
    const esFechaPasada = fechaUso < hoyActual;
    const esPagada = Boolean(nuevaCitaForm.marcar_pagada) || esFechaPasada || abrirCobroInmediato;
    const subtotalCalculado = nuevaCitaForm.monto !== '' && nuevaCitaForm.monto !== null ? Number(nuevaCitaForm.monto) : 14000;
    const descVal = Number(nuevaCitaForm.descuento) || 0;

    const payload = {
        cliente_id: nuevaCitaForm.cliente_id || null,
        nombre: nuevaCitaForm.nombre.trim(),
        telefono: nuevaCitaForm.telefono ? nuevaCitaForm.telefono.trim() : null,
        fecha: fechaUso,
        hora: nuevaCitaForm.hora,
        trabajador_id: barberoIdFinal,
        servicios: nuevaCitaForm.servicio_id ? [nuevaCitaForm.servicio_id] : [],
        monto: subtotalCalculado,
        marcar_pagada: esPagada,
        es_staff: true,
        metodo_pago: nuevaCitaForm.metodo_pago || 'Efectivo',
        descuento: descVal
    };

    try {
      const res = await fetch(`${API_URL}/api.php?action=agendar_cita`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.status === 'success') {
          const totalMostrado = Number(data.total_pagado !== undefined && data.total_pagado !== null ? data.total_pagado : (payload.monto || 14000));
          const msg = esPagada 
            ? `✅ Cita registrada y cobrada exitosamente ($${totalMostrado.toLocaleString('es-CL')} • ${payload.metodo_pago})` 
            : (abrirCobroInmediato ? "✅ Cita agendada. Abriendo módulo de cobro..." : "✅ Cita agendada exitosamente.");
          showToast(msg, "success");
          setShowModalCita(false);
          setSugerenciasCitaRut([]);
          setShowDropdownCitaRut(false);
          setClienteCitaEncontrado(null);

          const barberoObj = trabajadores.find(t => String(t.id) === String(payload.trabajador_id));
          const barberoNombre = barberoObj ? barberoObj.nombre : 'Barbero';
          const servicioObj = servicios.find(s => String(s.id) === String(nuevaCitaForm.servicio_id));
          const servicioNombre = servicioObj ? servicioObj.nombre : 'Corte / Servicio';

          setNuevaCitaForm({ 
            fecha: fechaCalendario, 
            rut: '', 
            nombre: '', 
            telefono: '', 
            trabajador_id: '', 
            hora: '10:00', 
            servicio_id: '', 
            monto: '', 
            marcar_pagada: false, 
            metodo_pago: 'Efectivo', 
            descuento: 0 
          });

          // Actualizar calendario de inmediato de forma rápida
          cargarCalendario(fechaUso, vistaCalendario);

          // Si el usuario pidió agendar y cobrar inmediatamente (y la cita no estaba ya pagada)
          if (abrirCobroInmediato && !esPagada) {
            setCobroActivo({
              id: data.cita_id,
              cliente_id: data.cliente_id,
              cliente: payload.nombre,
              cliente_rut: payload.rut,
              cliente_telefono: payload.telefono || '',
              trabajador_id: payload.trabajador_id,
              trabajador: barberoNombre,
              barbero: barberoNombre,
              servicios_nombres: servicioNombre,
              subtotal: subtotalCalculado,
              descuento: descVal,
              metodo: 'Efectivo',
              decant_producto_id: ''
            });
          }
      } else {
          showToast(data.error || 'Error al agendar cita', 'error');
      }
    } catch (err) {
      console.error("Error al agendar cita:", err);
      showToast('Error de conexión al agendar cita', 'error');
    }
  };

  const handleCambiarEstadoCita = async (citaId, nuevoEstado) => {
    // 1. Actualización optimista inmediata en UI (0ms de espera visual)
    setCitasCalendario(prev => prev.map(c => c.id === citaId ? { ...c, estado: nuevoEstado } : c));
    setCitaDetalleModal(null);
    setActualizandoCita(true);

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=cambiar_estado_cita`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cita_id: citaId, estado: nuevoEstado })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast(data.message || `Estado actualizado a ${nuevoEstado}`, 'success');
        cargarCalendario(fechaCalendario, vistaCalendario);
      } else {
        showToast(data.message || 'Error al actualizar cita', 'error');
        cargarCalendario(fechaCalendario, vistaCalendario);
      }
    } catch (err) {
      showToast('Error de conexión', 'error');
      cargarCalendario(fechaCalendario, vistaCalendario);
    } finally {
      setActualizandoCita(false);
    }
  };

  const handleEliminarCita = async (citaId) => {
    if (!window.confirm("¿Estás seguro de eliminar esta cita del sistema? Esta acción no se puede deshacer.")) return;
    
    // 1. Actualización optimista inmediata en UI (0ms de espera visual)
    setCitasCalendario(prev => prev.filter(c => c.id !== citaId));
    setCitaDetalleModal(null);
    setActualizandoCita(true);

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=eliminar_cita`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cita_id: citaId })
      });
      const data = await res.json();
      if (data.status === 'success') {
        showToast(data.message || 'Cita eliminada correctamente', 'success');
        cargarCalendario(fechaCalendario, vistaCalendario);
      } else {
        showToast(data.message || 'Error al eliminar', 'error');
        cargarCalendario(fechaCalendario, vistaCalendario);
      }
    } catch (err) {
      showToast('Error de conexión', 'error');
      cargarCalendario(fechaCalendario, vistaCalendario);
    } finally {
      setActualizandoCita(false);
    }
  };

  const guardarNotasCRM = async (cliente_id, notas_crm) => {
    await fetch(`${API_URL}/admin_api.php?action=guardar_notas_crm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cliente_id, notas_crm })
    });
    // alert removido para evitar bloqueos
    cargarCRM();
  };

  const cargarBodega = async () => {
    try {
      const resP = await fetch(`${API_URL}/admin_api.php?action=get_productos`);
      if (resP.ok) {
        const dP = await resP.json();
        if (Array.isArray(dP)) setProductos(dP);
      }
      const resC = await fetch(`${API_URL}/admin_api.php?action=get_categorias`);
      if (resC.ok) {
        const dC = await resC.json();
        if (Array.isArray(dC)) setCategorias(dC);
      }
    } catch (e) {
      console.error("Error al cargar bodega:", e);
    }
  };

  const cargarEquipo = async () => {
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=get_trabajadores`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setTrabajadores(data);
      }
    } catch (e) {
      console.error("Error al cargar equipo:", e);
    }
  };

  const cargarServicios = async () => {
    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=get_servicios`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setServicios(data);
      }
    } catch (e) {
      console.error("Error al cargar servicios:", e);
    }
  };

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setSubiendoImagenProd(true);
    const uploadedUrls = [];
    let errores = 0;

    for (const file of files) {
      const formData = new FormData();
      formData.append('image', file);
      formData.append('type', 'producto');
      
      try {
        const res = await fetch(`${API_URL}/admin_api.php?action=upload_image&type=producto`, {
          method: 'POST',
          body: formData
        });
        const data = await res.json();
        if (data.status === 'success' && data.url) {
          uploadedUrls.push(data.url);
        } else {
          errores++;
        }
      } catch (err) {
        errores++;
      }
    }

    if (uploadedUrls.length > 0) {
      setEditingProd(prev => {
        const prevUrls = prev?.imagen_url ? prev.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
        const combined = [...prevUrls, ...uploadedUrls];
        return {
          ...prev,
          imagen_url: combined.join(', ')
        };
      });
      showToast(`¡${uploadedUrls.length} ${uploadedUrls.length === 1 ? 'imagen subida' : 'imágenes subidas'} con éxito!`, 'success');
    }

    if (errores > 0) {
      alert(`Hubo un problema subiendo ${errores} archivo(s). Asegúrate de que sean imágenes válidas (JPG, PNG, WEBP).`);
    }

    setSubiendoImagenProd(false);
    e.target.value = '';
  };

  const handleSlotImageUpload = async (slotIndex, file) => {
    if (!file) return;

    setSubiendoImagenProd(true);
    const formData = new FormData();
    formData.append('image', file);
    formData.append('type', 'producto');

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=upload_image&type=producto`, {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (data.status === 'success' && data.url) {
        setEditingProd(prev => {
          const urls = prev?.imagen_url ? prev.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
          if (slotIndex < urls.length) {
            urls[slotIndex] = data.url;
          } else {
            urls.push(data.url);
          }
          return {
            ...prev,
            imagen_url: urls.join(', ')
          };
        });
        showToast(slotIndex === 0 ? '⭐ ¡Foto de portada actualizada!' : `¡Foto #${slotIndex + 1} actualizada con éxito!`, 'success');
      } else {
        alert(data.error || 'Error al subir la imagen');
      }
    } catch (err) {
      alert('Error de conexión al subir la imagen');
    } finally {
      setSubiendoImagenProd(false);
    }
  };

  const handleMoveProductImage = (fromIndex, toIndex) => {
    setEditingProd(prev => {
      const urls = prev?.imagen_url ? prev.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
      if (fromIndex < 0 || fromIndex >= urls.length || toIndex < 0 || toIndex >= urls.length) return prev;
      const target = urls[fromIndex];
      urls.splice(fromIndex, 1);
      urls.splice(toIndex, 0, target);
      return {
        ...prev,
        imagen_url: urls.join(', ')
      };
    });
  };

  const handleRemoveProductImage = (indexToRemove) => {
    setEditingProd(prev => {
      const urls = prev?.imagen_url ? prev.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
      const filtered = urls.filter((_, idx) => idx !== indexToRemove);
      return {
        ...prev,
        imagen_url: filtered.join(', ')
      };
    });
  };

  const handleSetMainProductImage = (indexToMain) => {
    setEditingProd(prev => {
      const urls = prev?.imagen_url ? prev.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
      if (indexToMain <= 0 || indexToMain >= urls.length) return prev;
      const target = urls[indexToMain];
      const rest = urls.filter((_, idx) => idx !== indexToMain);
      return {
        ...prev,
        imagen_url: [target, ...rest].join(', ')
      };
    });
    showToast('⭐ ¡Nueva foto de portada establecida!', 'success');
  };

  const handleBarberoPhotoUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Vista previa instantánea
    const localPreview = URL.createObjectURL(file);
    setEditingTrabajador(prev => ({ ...prev, foto_perfil: localPreview }));
    setSubiendoFotoBarbero(true);

    const formData = new FormData();
    formData.append('image', file);
    formData.append('type', 'barbero');

    try {
      const res = await fetch(`${API_URL}/admin_api.php?action=upload_image&type=barbero`, {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (data.status === 'success') {
        setEditingTrabajador(prev => ({ ...prev, foto_perfil: data.url }));
        showToast('Foto del barbero subida con éxito', 'success');
      } else {
        alert(data.error || 'Error al subir la foto del barbero');
      }
    } catch (err) {
      alert('Error de conexión al subir la foto');
    } finally {
      setSubiendoFotoBarbero(false);
    }
  };

  const guardarProducto = async (e) => {
    e.preventDefault();
    const isNew = !editingProd.id;
    await fetch(`${API_URL}/admin_api.php?action=${isNew ? 'add' : 'update'}_producto`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(editingProd)
    });
    setEditingProd(null);
    cargarBodega();
  };

  const borrarProducto = async (id) => {
    if (!window.confirm("¿Seguro de eliminar este producto?")) return;
    await fetch(`${API_URL}/admin_api.php?action=delete_producto`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id})
    });
    cargarBodega();
  };

  const guardarTrabajador = async (e) => {
    e.preventDefault();
    const isNew = !editingTrabajador.id;
    await fetch(`${API_URL}/admin_api.php?action=${isNew ? 'add' : 'update'}_trabajador`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(editingTrabajador)
    });
    setEditingTrabajador(null);
    cargarEquipo();
  };

  const toggleTrabajador = async (id) => {
    await fetch(`${API_URL}/admin_api.php?action=toggle_trabajador`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id})
    });
    cargarEquipo();
  };

  const guardarServicio = async (e) => {
    e.preventDefault();
    const isNew = !editingServicio.id;
    await fetch(`${API_URL}/admin_api.php?action=${isNew ? 'add' : 'update'}_servicio`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(editingServicio)
    });
    setEditingServicio(null);
    cargarServicios();
  };

  const borrarServicio = async (id) => {
    if (!window.confirm("¿Seguro de eliminar este servicio permanentemente?")) return;
    await fetch(`${API_URL}/admin_api.php?action=delete_servicio`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id})
    });
    cargarServicios();
  };


  // Configuración de Pestañas de Navegación
  const navTabs = [
    { id: 'dashboard', label: 'Dashboard', icon: '📊' },
    { id: 'calendario', label: 'Calendario', icon: '📅' },
    { id: 'analitica', label: 'Analítica', icon: '📈' },
    { id: 'caja', label: 'Caja', icon: '💰' },
    { id: 'crm', label: 'CRM', icon: '👥' },
    { id: 'servicios', label: 'Servicios', icon: '✂️' },
    { id: 'pedidos', label: 'Pedidos', icon: '🛍️' },
    { id: 'bodega', label: 'Inventario', icon: '📦' },
    { id: 'equipo', label: 'Equipo', icon: '👥' }
  ];

  const currentTabInfo = navTabs.find(t => t.id === tab) || { label: 'Panel', icon: '⚙️' };

  // --- STYLES ---
  const sidebarBtnStyle = (isActive) => ({
    width: '100%',
    padding: isCompact ? '14px 6px' : '14px 20px',
    textAlign: isCompact ? 'center' : 'left',
    background: isActive ? 'rgba(212, 175, 55, 0.15)' : 'transparent',
    color: isActive ? 'var(--gold-jewel)' : '#ccc',
    border: 'none',
    borderRight: !isCompact && isActive ? '3px solid var(--gold-jewel)' : '3px solid transparent',
    borderLeft: isCompact && isActive ? '3px solid var(--gold-jewel)' : 'none',
    cursor: 'pointer',
    fontSize: isCompact ? '1.25rem' : '0.95rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: isCompact ? 'center' : 'flex-start',
    gap: isCompact ? '0' : '12px',
    transition: 'all 0.2s ease',
    whiteSpace: 'nowrap',
    borderRadius: isCompact ? '8px' : '0',
    margin: isCompact ? '2px auto' : '0'
  });

  const tableHeaderStyle = { padding: isMobile ? '10px 8px' : '15px', textAlign: 'left', color: 'var(--text-secondary)', borderBottom: '1px solid #333', fontSize: isMobile ? '0.76rem' : '0.9rem', textTransform: 'uppercase' };
  const tableCellStyle = { padding: isMobile ? '10px 8px' : '15px', borderBottom: '1px solid #222', color: '#eee', verticalAlign: 'middle', fontSize: isMobile ? '0.82rem' : '0.9rem' };

  const guardarComisiones = async () => {
    await fetch(`${API_URL}/admin_api.php?action=configurar_comisiones_dia`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...comisionesConfig, fecha: new Date().toISOString().split('T')[0] })
    });
    alert('Comisiones del día actualizadas.');
  };

  const modificarComisionDia = async (fecha, pctActual) => {
    const nuevoPct = window.prompt(`Ajustar comisión del barbero para la fecha ${fecha} (%):`, pctActual);
    if (nuevoPct === null) return;
    const pctNum = parseFloat(nuevoPct);
    if (isNaN(pctNum) || pctNum < 0 || pctNum > 100) {
      return alert("Por favor ingresa un porcentaje numérico válido entre 0 y 100.");
    }
    const pctTienda = Math.round((100 - pctNum) * 100) / 100;
    await fetch(`${API_URL}/admin_api.php?action=configurar_comisiones_dia`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fecha, porcentaje_barbero: pctNum, porcentaje_tienda: pctTienda })
    });
    
    // Recargar liquidaciones completas
    const resLiq = await fetch(`${API_URL}/admin_api.php?action=get_liquidacion_barberos&inicio=${liqFechaInicio}&fin=${liqFechaFin}&barbero_id=${liqBarberoId}`);
    const dataLiq = await resLiq.json();
    setLiquidacionData(dataLiq);
    
    if (barberoDetalleModal) {
      const bActualizado = (dataLiq.barberos || []).find(b => b.barbero_id === barberoDetalleModal.barbero_id);
      if (bActualizado) setBarberoDetalleModal(bActualizado);
    }
  };

  const renderCaja = () => {
    const citasPendientesCount = citasCaja.filter(c => c.estado !== 'Completada').length;
    const prodsDisponibles = (productos || []).filter(p => {
      const matchCat = catVentaFiltro === 'todas' || String(p.categoria_id) === String(catVentaFiltro);
      if (!matchCat) return false;
      if (!busquedaProdVenta.trim()) return true;
      const term = busquedaProdVenta.trim().toLowerCase();
      return (
        (p.nombre && p.nombre.toLowerCase().includes(term)) ||
        (p.categoria_nombre && p.categoria_nombre.toLowerCase().includes(term)) ||
        (p.descripcion && p.descripcion.toLowerCase().includes(term))
      );
    });

    const subtotalVenta = carritoVenta.reduce((sum, it) => {
      const p = parseFloat(String(it.precio).replace(/[^0-9.-]+/g, '')) || 0;
      const c = parseInt(it.cantidad, 10) || 1;
      return sum + (p * c);
    }, 0);
    const descVenta = Math.min(subtotalVenta, Math.max(0, parseFloat(String(ventaCatalogoForm.descuento).replace(/[^0-9.-]+/g, '')) || 0));
    const totalVenta = Math.max(0, subtotalVenta - descVenta);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
        
        {/* Cabecera Principal de Caja */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
          <div>
            <h2 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.4rem', display: 'flex', alignItems: 'center', gap: '10px' }}>
              💰 Caja & Punto de Venta (POS)
              {estadoCaja === 'abierta' && (
                <span style={{ fontSize: '0.75rem', background: 'rgba(46, 204, 113, 0.2)', color: '#2ecc71', border: '1px solid #2ecc71', padding: '2px 8px', borderRadius: '12px' }}>
                  🟢 Caja Abierta
                </span>
              )}
            </h2>
            <span style={{ fontSize: '0.82rem', color: '#aaa' }}>
              Venta de productos de mostrador, recepción de pagos de citas y emisión de boletas térmicas
            </span>
          </div>

          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            {estadoCaja === 'abierta' ? (
              <button 
                className="btn-outline-gold" 
                style={{ borderColor: '#e74c3c', color: '#e74c3c', padding: '8px 14px', fontWeight: 'bold', fontSize: '0.82rem' }} 
                onClick={() => setShowCerrarCaja(true)}
              >
                🔒 Cerrar Jornada
              </button>
            ) : (
              <button 
                className="btn-primary" 
                style={{ padding: '8px 16px', fontWeight: 'bold', fontSize: '0.85rem' }} 
                onClick={() => setShowAbrirCaja(true)}
              >
                🔓 Abrir Caja del Día
              </button>
            )}

            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', background: 'rgba(26, 26, 26, 0.8)', padding: '6px 14px', borderRadius: '10px', border: '1px solid #333' }}>
              <span style={{ color: '#aaa', fontSize: '0.78rem' }}>Comisiones:</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '0.72rem', color: '#ccc' }}>Barbero %</span>
                <input type="number" className="input-field" style={{ margin: 0, padding: '3px 5px', width: '50px', fontSize: '0.8rem' }} value={comisionesConfig.porcentaje_barbero} onChange={e => setComisionesConfig({...comisionesConfig, porcentaje_barbero: e.target.value})} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '0.72rem', color: '#ccc' }}>Tienda %</span>
                <input type="number" className="input-field" style={{ margin: 0, padding: '3px 5px', width: '50px', fontSize: '0.8rem' }} value={comisionesConfig.porcentaje_tienda} onChange={e => setComisionesConfig({...comisionesConfig, porcentaje_tienda: e.target.value})} />
              </div>
              <button className="btn-outline-gold" style={{ padding: '3px 10px', fontSize: '0.75rem' }} onClick={guardarComisiones}>Guardar</button>
            </div>
          </div>
        </div>

        {/* Métricas Rápidas de Caja */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
          <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid rgba(212, 175, 55, 0.3)', borderRadius: '12px', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Ingresos Totales Hoy</span>
              <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: 'var(--gold-jewel)', marginTop: '2px' }}>
                ${Number(datosCaja?.ingresos?.Total || 0).toLocaleString('es-CL')}
              </div>
            </div>
            <span style={{ fontSize: '1.8rem' }}>💰</span>
          </div>

          <div style={{ background: 'rgba(46, 204, 113, 0.08)', border: '1px solid rgba(46, 204, 113, 0.3)', borderRadius: '12px', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Efectivo en Caja</span>
              <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: '#2ecc71', marginTop: '2px' }}>
                ${Number(datosCaja?.ingresos?.Efectivo || 0).toLocaleString('es-CL')}
              </div>
            </div>
            <span style={{ fontSize: '1.8rem' }}>💵</span>
          </div>

          <div style={{ background: 'rgba(52, 152, 219, 0.08)', border: '1px solid rgba(52, 152, 219, 0.3)', borderRadius: '12px', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Transf. / Tarjetas</span>
              <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: '#3498db', marginTop: '2px' }}>
                ${Number((datosCaja?.ingresos?.Transferencia || 0) + (datosCaja?.ingresos?.Tarjeta || 0)).toLocaleString('es-CL')}
              </div>
            </div>
            <span style={{ fontSize: '1.8rem' }}>💳</span>
          </div>
        </div>

        {/* Pestañas de Sub-Vistas en Caja */}
        <div style={{ display: 'flex', gap: '10px', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setCajaSubTab('vender')}
            style={{
              padding: '10px 18px',
              borderRadius: '8px',
              border: cajaSubTab === 'vender' ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
              background: cajaSubTab === 'vender' ? 'linear-gradient(135deg, #d4af37 0%, #aa820a 100%)' : 'rgba(255,255,255,0.04)',
              color: cajaSubTab === 'vender' ? '#000' : '#ccc',
              fontWeight: 'bold',
              fontSize: '0.9rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.2s ease',
              boxShadow: cajaSubTab === 'vender' ? '0 4px 15px rgba(212, 175, 55, 0.35)' : 'none'
            }}
          >
            <span>🛒</span> Vender Productos (Catálogo POS)
            {carritoVenta.length > 0 && (
              <span style={{ background: cajaSubTab === 'vender' ? '#000' : 'var(--gold-jewel)', color: cajaSubTab === 'vender' ? '#fff' : '#000', padding: '1px 6px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                {carritoVenta.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCajaSubTab('cobros')}
            style={{
              padding: '10px 18px',
              borderRadius: '8px',
              border: cajaSubTab === 'cobros' ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
              background: cajaSubTab === 'cobros' ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.04)',
              color: cajaSubTab === 'cobros' ? 'var(--gold-jewel)' : '#ccc',
              fontWeight: 'bold',
              fontSize: '0.9rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.2s ease'
            }}
          >
            <span>✂️</span> Citas por Cobrar
            {citasPendientesCount > 0 && (
              <span style={{ background: '#e74c3c', color: '#fff', padding: '1px 7px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                {citasPendientesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCajaSubTab('boletas')}
            style={{
              padding: '10px 18px',
              borderRadius: '8px',
              border: cajaSubTab === 'boletas' ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
              background: cajaSubTab === 'boletas' ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.04)',
              color: cajaSubTab === 'boletas' ? 'var(--gold-jewel)' : '#ccc',
              fontWeight: 'bold',
              fontSize: '0.9rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.2s ease'
            }}
          >
            <span>📋</span> Registro de Boletas de Hoy
            <span style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', padding: '1px 7px', borderRadius: '10px', fontSize: '0.75rem' }}>
              {ventasCajaHoy.length}
            </span>
          </button>
        </div>

        {/* 🛒 SUB-TAB 1: VENTA DE PRODUCTOS (CATÁLOGO POS) DIRECTO EN CAJA */}
        {cajaSubTab === 'vender' && (
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.3fr 1fr', gap: '20px', alignItems: 'start' }}>
            
            {/* Columna Catálogo de Productos */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', background: 'rgba(26, 26, 26, 0.7)', backdropFilter: 'blur(10px)', padding: '18px', borderRadius: '14px', border: '1px solid rgba(212, 175, 55, 0.3)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <strong style={{ color: 'var(--gold-jewel)', fontSize: '1.05rem' }}>📦 Artículos y Productos Disponibles</strong>
                  <div style={{ fontSize: '0.78rem', color: '#888' }}>Selecciona los productos para agregarlos al pedido</div>
                </div>
                <span style={{ fontSize: '0.8rem', background: 'rgba(255,255,255,0.06)', padding: '4px 10px', borderRadius: '10px', color: '#ccc' }}>
                  {prodsDisponibles.length} productos
                </span>
              </div>

              {/* Filtro y Buscador */}
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.2fr 1fr', gap: '10px' }}>
                <input 
                  type="text"
                  className="input-field"
                  placeholder="🔍 Buscar perfume, gorra, decant..."
                  value={busquedaProdVenta}
                  onChange={e => setBusquedaProdVenta(e.target.value)}
                  style={{ margin: 0, fontSize: '0.85rem' }}
                />

                <select 
                  className="input-field" 
                  value={catVentaFiltro} 
                  onChange={e => setCatVentaFiltro(e.target.value)}
                  style={{ margin: 0, fontSize: '0.85rem' }}
                >
                  <option value="todas">Todas las categorías</option>
                  {(categorias || []).map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.nombre}</option>
                  ))}
                </select>
              </div>

              {/* Grid de Productos */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '12px', maxHeight: '520px', overflowY: 'auto', paddingRight: '4px' }}>
                {prodsDisponibles.length === 0 ? (
                  <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 10px', color: '#888' }}>
                    <div style={{ fontSize: '2rem', marginBottom: '8px' }}>📦</div>
                    <p style={{ margin: 0, color: '#aaa' }}>No se encontraron productos disponibles con estos filtros.</p>
                  </div>
                ) : (
                  prodsDisponibles.map(prod => {
                    const stockNum = Number(prod.stock) || 0;
                    const sinStock = stockNum <= 0;
                    const pNum = parseFloat(String(prod.precio).replace(/[^0-9.-]+/g, '')) || 0;
                    const enCarrito = carritoVenta.find(it => it.id === prod.id);

                    const prodImages = prod.imagen_url ? prod.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
                    const mainImage = prodImages.length > 0 ? resolveImageUrl(prodImages[0]) : '';
                    const isGorra = (prod.nombre || '').toLowerCase().includes('gorra') || (prod.categoria_nombre || '').toLowerCase().includes('gorra');
                    const isPerfume = (prod.nombre || '').toLowerCase().includes('perfume') || (prod.categoria_nombre || '').toLowerCase().includes('perfume');
                    const isDecant = (prod.nombre || '').toLowerCase().includes('decant');
                    const isAromat = (prod.nombre || '').toLowerCase().includes('aromat') || (prod.categoria_nombre || '').toLowerCase().includes('aromat');
                    const emojiDefault = isGorra ? '🧢' : (isDecant ? '🧪' : (isAromat ? '🌿' : (isPerfume ? '✨' : '🛍️')));

                    return (
                      <div 
                        key={prod.id}
                        onClick={() => !sinStock && agregarAlCarritoVenta(prod)}
                        style={{
                          background: enCarrito ? 'rgba(212, 175, 55, 0.12)' : 'rgba(0,0,0,0.4)',
                          border: enCarrito ? '1.5px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.08)',
                          borderRadius: '10px',
                          padding: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          cursor: sinStock ? 'not-allowed' : 'pointer',
                          opacity: sinStock ? 0.45 : 1,
                          transition: 'all 0.15s ease',
                          position: 'relative'
                        }}
                      >
                        {enCarrito && (
                          <div style={{ position: 'absolute', top: '6px', right: '6px', background: 'var(--gold-jewel)', color: '#000', fontWeight: 'bold', fontSize: '0.72rem', borderRadius: '50%', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3 }}>
                            {enCarrito.cantidad}
                          </div>
                        )}

                        <div style={{ width: '100%', height: '95px', borderRadius: '6px', overflow: 'hidden', background: '#1c1c1c', marginBottom: '8px', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {mainImage ? (
                            <img 
                              src={mainImage} 
                              alt={prod.nombre} 
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }} 
                              onError={e => { 
                                e.currentTarget.style.display = 'none'; 
                                if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = 'flex';
                              }}
                            />
                          ) : null}
                          <div style={{ display: mainImage ? 'none' : 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.5)', fontSize: '2.5rem' }}>
                            {emojiDefault}
                          </div>
                          {prodImages.length > 1 && (
                            <div style={{ position: 'absolute', bottom: '4px', right: '4px', background: 'rgba(0,0,0,0.85)', color: 'var(--gold-jewel)', border: '1px solid rgba(212,175,55,0.4)', borderRadius: '4px', padding: '1px 5px', fontSize: '0.65rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '2px', zIndex: 2 }}>
                              📷 {prodImages.length}
                            </div>
                          )}
                        </div>

                        <div>
                          <div style={{ fontSize: '0.72rem', color: '#888', textTransform: 'uppercase' }}>{prod.categoria_nombre || 'Producto'}</div>
                          <div style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#fff', lineHeight: '1.2', margin: '3px 0' }}>{prod.nombre}</div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                            <span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '0.95rem' }}>${pNum.toLocaleString('es-CL')}</span>
                            <span style={{ fontSize: '0.72rem', color: sinStock ? '#e74c3c' : (stockNum <= 3 ? '#f39c12' : '#2ecc71'), fontWeight: 'bold' }}>
                              {sinStock ? 'Agotado' : `${stockNum} unid`}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={sinStock}
                          style={{
                            marginTop: '8px',
                            padding: '5px',
                            borderRadius: '6px',
                            border: 'none',
                            background: sinStock ? '#444' : (enCarrito ? 'var(--gold-jewel)' : 'rgba(212, 175, 55, 0.2)'),
                            color: enCarrito ? '#000' : 'var(--gold-jewel)',
                            fontWeight: 'bold',
                            fontSize: '0.78rem',
                            cursor: sinStock ? 'not-allowed' : 'pointer'
                          }}
                        >
                          {sinStock ? 'Sin Stock' : (enCarrito ? '➕ Agregar otro' : '➕ Agregar')}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Columna Carrito / Cobro de Mostrador */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', background: 'rgba(26, 26, 26, 0.85)', backdropFilter: 'blur(10px)', padding: '20px', borderRadius: '14px', border: '2px solid var(--gold-jewel)', boxShadow: '0 10px 30px rgba(0,0,0,0.6)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '10px' }}>
                <strong style={{ color: 'var(--gold-jewel)', fontSize: '1.1rem' }}>🛍️ Venta Mostrador</strong>
                <button 
                  type="button" 
                  onClick={setClienteMostradorVenta}
                  style={{ background: 'rgba(212, 175, 55, 0.15)', color: 'var(--gold-jewel)', border: '1px solid var(--gold-jewel)', borderRadius: '6px', padding: '4px 8px', fontSize: '0.75rem', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  ⚡ Cliente Mostrador
                </button>
              </div>

              {/* Ficha Rápida de Cliente */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ position: 'relative' }}>
                  <label style={{ fontSize: '0.78rem', color: '#aaa', display: 'block', marginBottom: '3px' }}>👤 Nombre y Apellido del Cliente:</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    placeholder="Escribe el nombre para buscar o registrar" 
                    value={ventaCatalogoForm.nombre} 
                    onChange={e => handleNombreChangeVenta(e.target.value)}
                    onFocus={() => sugerenciasVentaRut.length > 0 && setShowDropdownVentaRut(true)}
                    style={{ margin: 0, fontSize: '0.85rem' }} 
                  />
                  {showDropdownVentaRut && sugerenciasVentaRut.length > 0 && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#181818', border: '2px solid var(--gold-jewel)', borderRadius: '8px', zIndex: 100, maxHeight: '180px', overflowY: 'auto', marginTop: '3px' }}>
                      {sugerenciasVentaRut.map(cli => (
                        <div 
                          key={cli.id} 
                          onClick={() => seleccionarSugerenciaVenta(cli)} 
                          style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                        >
                          <strong style={{ color: '#fff' }}>👤 {cli.nombre}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ fontSize: '0.78rem', color: '#aaa', display: 'block', marginBottom: '3px' }}>📱 WhatsApp / Teléfono:</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    placeholder="+569..." 
                    value={ventaCatalogoForm.telefono} 
                    onChange={e => setVentaCatalogoForm({...ventaCatalogoForm, telefono: e.target.value})}
                    style={{ margin: 0, fontSize: '0.85rem' }} 
                  />
                </div>
              </div>

              {/* Lista de Ítems en Carrito */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '10px' }}>
                <span style={{ fontSize: '0.82rem', color: '#aaa', fontWeight: 'bold' }}>Ítems en el Carrito ({carritoVenta.length}):</span>
                {carritoVenta.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '25px 10px', color: '#666', fontSize: '0.85rem' }}>
                    🛒 Selecciona productos del catálogo a la izquierda para agregarlos aquí.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '200px', overflowY: 'auto', marginTop: '8px' }}>
                    {carritoVenta.map(item => (
                      <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(0,0,0,0.3)', padding: '8px 10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                        <div style={{ flex: 1, minWidth: 0, marginRight: '10px' }}>
                          <div style={{ color: '#fff', fontSize: '0.82rem', fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.nombre}</div>
                          <div style={{ color: 'var(--gold-jewel)', fontSize: '0.78rem' }}>${Number(item.precio).toLocaleString('es-CL')} c/u</div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button type="button" onClick={() => modificarCantidadCarritoVenta(item.id, -1)} style={{ width: '24px', height: '24px', borderRadius: '4px', background: '#333', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}>-</button>
                          <span style={{ fontSize: '0.85rem', fontWeight: 'bold', minWidth: '18px', textAlign: 'center' }}>{item.cantidad}</span>
                          <button type="button" onClick={() => modificarCantidadCarritoVenta(item.id, 1)} style={{ width: '24px', height: '24px', borderRadius: '4px', background: '#333', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}>+</button>
                          <button type="button" onClick={() => eliminarDelCarritoVenta(item.id)} style={{ background: 'transparent', border: 'none', color: '#e74c3c', cursor: 'pointer', fontSize: '0.9rem', marginLeft: '4px' }}>🗑️</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Totales y Método de Pago */}
              <div style={{ background: 'rgba(0,0,0,0.4)', padding: '12px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#aaa' }}>
                  <span>Subtotal:</span>
                  <strong style={{ color: '#fff' }}>${subtotalVenta.toLocaleString('es-CL')}</strong>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem', color: '#aaa' }}>
                  <span>Descuento ($):</span>
                  <input 
                    type="number" 
                    min="0" 
                    step="500" 
                    value={ventaCatalogoForm.descuento || 0} 
                    onChange={e => setVentaCatalogoForm({...ventaCatalogoForm, descuento: e.target.value})} 
                    style={{ width: '90px', padding: '3px 6px', margin: 0, fontSize: '0.82rem', textAlign: 'right' }} 
                    className="input-field" 
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.1)', fontSize: '1.2rem', fontWeight: 'bold' }}>
                  <span style={{ color: '#fff' }}>TOTAL:</span>
                  <span style={{ color: 'var(--gold-jewel)', fontSize: '1.4rem' }}>${totalVenta.toLocaleString('es-CL')}</span>
                </div>

                <div style={{ marginTop: '4px' }}>
                  <label style={{ fontSize: '0.78rem', color: '#aaa', display: 'block', marginBottom: '3px' }}>Método de Pago:</label>
                  <select 
                    className="input-field" 
                    value={ventaCatalogoForm.metodo_pago} 
                    onChange={e => setVentaCatalogoForm({...ventaCatalogoForm, metodo_pago: e.target.value})}
                    style={{ margin: 0, fontSize: '0.85rem' }}
                  >
                    <option value="Efectivo" style={{color: '#000'}}>💵 Efectivo</option>
                    <option value="Transferencia" style={{color: '#000'}}>📱 Transferencia</option>
                    <option value="Tarjeta" style={{color: '#000'}}>💳 Tarjeta (Débito / Crédito)</option>
                  </select>
                </div>
              </div>

              {/* Botones de Confirmar Venta */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="button"
                  disabled={guardandoVentaCatalogo || carritoVenta.length === 0}
                  onClick={() => handleConfirmarVentaCatalogo(true)}
                  className="btn-primary"
                  style={{
                    padding: '13px',
                    fontWeight: 'bold',
                    fontSize: '0.95rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 20px rgba(212, 175, 55, 0.4)',
                    cursor: (guardandoVentaCatalogo || carritoVenta.length === 0) ? 'not-allowed' : 'pointer'
                  }}
                >
                  {guardandoVentaCatalogo ? '⏳ Procesando...' : '🖨️ Cobrar e Imprimir Boleta'}
                </button>

                <button
                  type="button"
                  disabled={guardandoVentaCatalogo || carritoVenta.length === 0}
                  onClick={() => handleConfirmarVentaCatalogo(false)}
                  className="btn-outline-gold"
                  style={{
                    padding: '10px',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    cursor: (guardandoVentaCatalogo || carritoVenta.length === 0) ? 'not-allowed' : 'pointer'
                  }}
                >
                  {guardandoVentaCatalogo ? '⏳ Procesando...' : '💾 Solo Cobrar (Sin Imprimir)'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ✂️ SUB-TAB 2: CITAS POR COBRAR */}
        {cajaSubTab === 'cobros' && (
          <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto' }}>
            <div style={{ padding: '14px 20px', borderBottom: '1px solid rgba(255,255,255,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: 'var(--gold-jewel)', fontSize: '0.95rem' }}>✂️ Clientes / Citas Esperando Cobro</strong>
              <span style={{ fontSize: '0.8rem', color: '#888' }}>{citasPendientesCount} pendientes</span>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={tableHeaderStyle}>Hora</th>
                  <th style={tableHeaderStyle}>Cliente</th>
                  <th style={tableHeaderStyle}>Barbero</th>
                  <th style={tableHeaderStyle}>Subtotal</th>
                  <th style={tableHeaderStyle}>Cobrar</th>
                </tr>
              </thead>
              <tbody>
                {citasCaja.length === 0 ? (
                  <tr><td colSpan="5" style={{...tableCellStyle, textAlign: 'center', padding: '30px', color: '#888'}}>No hay clientes esperando pago.</td></tr>
                ) : (
                  citasCaja.map((c, i) => (
                    <tr key={c.id}>
                      <td style={tableCellStyle}>{c.hora.slice(0,5)}</td>
                      <td style={tableCellStyle}>{c.cliente}</td>
                      <td style={tableCellStyle}>{c.barbero}</td>
                      <td style={{...tableCellStyle, color: 'var(--gold-jewel)'}}>${Number(c.subtotal).toLocaleString('es-CL')}</td>
                      <td style={tableCellStyle}>
                        {c.estado === 'Completada' ? (
                            <span style={{ color: 'var(--green-emerald-light)', fontWeight: 'bold' }}>Cobrado (${Number(c.total_pagado).toLocaleString('es-CL')})</span>
                        ) : (
                            <button className="btn-primary" onClick={() => {
                              const subVal = Number(c.subtotal) > 0 ? Number(c.subtotal) : (Number(c.total_pagado) > 0 ? Number(c.total_pagado) : 14000);
                              setCobroActivo({
                                ...c,
                                subtotal: subVal,
                                descuento: Number(c.descuento) || 0,
                                metodo: c.metodo_pago || 'Efectivo',
                                decant_producto_id: ''
                              });
                            }}>Cobrar</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 📋 SUB-TAB 3: REGISTRO DE BOLETAS DE HOY */}
        {cajaSubTab === 'boletas' && (
          <div style={{ background: 'rgba(26, 26, 26, 0.7)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid rgba(212, 175, 55, 0.3)', overflow: 'hidden', boxShadow: '0 8px 30px rgba(0,0,0,0.5)' }}>
            
            {/* Encabezado y Filtros */}
            <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    📋 Registro de Ventas & Boletas de Hoy
                  </h3>
                  <span style={{ fontSize: '0.78rem', background: 'rgba(212, 175, 55, 0.15)', color: 'var(--gold-jewel)', border: '1px solid rgba(212, 175, 55, 0.4)', padding: '2px 8px', borderRadius: '10px', fontWeight: 'bold' }}>
                    {ventasCajaHoy.length} {ventasCajaHoy.length === 1 ? 'venta' : 'ventas'}
                  </span>
                </div>
                <span style={{ fontSize: '0.78rem', color: '#aaa' }}>
                  Visualiza todo lo vendido en el día (servicios y productos), consulta detalles y reimprime boletas térmicas.
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* Buscador en ventas de caja */}
                <div style={{ position: 'relative', minWidth: '220px' }}>
                  <input 
                    type="text"
                    className="input-field"
                    placeholder="🔍 Folio, cliente, producto..."
                    value={busquedaVentaCaja}
                    onChange={e => setBusquedaVentaCaja(e.target.value)}
                    style={{ margin: 0, padding: '7px 12px', fontSize: '0.82rem' }}
                  />
                  {busquedaVentaCaja && (
                    <button 
                      onClick={() => setBusquedaVentaCaja('')} 
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: '#888', cursor: 'pointer', fontSize: '0.85rem' }}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Filtro por tipo */}
                <div style={{ display: 'flex', gap: '4px', background: 'rgba(0,0,0,0.4)', padding: '3px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)' }}>
                  {[
                    { id: 'todas', label: 'Todas' },
                    { id: 'corte', label: '✂️ Cortes' },
                    { id: 'producto', label: '🛒 Productos' }
                  ].map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFiltroTipoVentaCaja(f.id)}
                      style={{
                        background: filtroTipoVentaCaja === f.id ? 'var(--gold-jewel)' : 'transparent',
                        color: filtroTipoVentaCaja === f.id ? '#000' : '#aaa',
                        border: 'none',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button 
                  className="btn-outline-gold"
                  onClick={cargarCaja}
                  style={{ padding: '6px 12px', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '5px' }}
                  title="Actualizar registro de ventas"
                >
                  🔄 Refrescar
                </button>
              </div>
            </div>

            {/* Contenido Tabla de Ventas */}
            {(() => {
              const termVenta = busquedaVentaCaja.trim().toLowerCase();
              const ventasFiltradas = ventasCajaHoy.filter(v => {
                const matchTipo = filtroTipoVentaCaja === 'todas' || v.tipo === filtroTipoVentaCaja;
                if (!matchTipo) return false;
                if (!termVenta) return true;
                return (
                  (v.folio && v.folio.toLowerCase().includes(termVenta)) ||
                  (v.cliente && v.cliente.toLowerCase().includes(termVenta)) ||
                  (v.cliente_rut && v.cliente_rut.toLowerCase().includes(termVenta)) ||
                  (v.barbero && v.barbero.toLowerCase().includes(termVenta)) ||
                  (v.metodo_pago && v.metodo_pago.toLowerCase().includes(termVenta)) ||
                  (v.items_texto && v.items_texto.toLowerCase().includes(termVenta))
                );
              });

              if (ventasFiltradas.length === 0) {
                return (
                  <div style={{ textAlign: 'center', padding: '40px 20px', color: '#888' }}>
                    <div style={{ fontSize: '2rem', marginBottom: '8px' }}>🎫</div>
                    <div style={{ fontSize: '0.95rem', color: '#ccc', fontWeight: 'bold' }}>
                      {ventasCajaHoy.length === 0 
                        ? 'Aún no se han registrado cobros ni ventas en caja el día de hoy.' 
                        : 'No se encontraron ventas con los filtros aplicados.'}
                    </div>
                    <span style={{ fontSize: '0.8rem', color: '#777' }}>
                      Al completar cobros de citas o realizar ventas desde "Vender Productos", aparecerán listadas aquí con su respectiva boleta térmica.
                    </span>
                  </div>
                );
              }

              return (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ background: 'rgba(0,0,0,0.3)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                        <th style={tableHeaderStyle}>Hora / Folio</th>
                        <th style={tableHeaderStyle}>Tipo</th>
                        <th style={tableHeaderStyle}>Cliente</th>
                        <th style={tableHeaderStyle}>Atendido por</th>
                        <th style={tableHeaderStyle}>Detalle de Artículos / Servicios</th>
                        <th style={tableHeaderStyle}>Método</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'right' }}>Total</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Boleta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ventasFiltradas.map((v, idx) => (
                        <tr 
                          key={`${v.tipo}_${v.id}_${idx}`} 
                          style={{ 
                            borderBottom: '1px solid rgba(255,255,255,0.04)',
                            background: idx % 2 === 0 ? 'rgba(255,255,255,0.015)' : 'transparent',
                            transition: 'background 0.15s ease'
                          }}
                        >
                          {/* Hora y Folio */}
                          <td style={tableCellStyle}>
                            <div style={{ fontWeight: 'bold', color: '#fff' }}>{v.hora ? v.hora.slice(0, 5) : '--:--'}</div>
                            <span style={{ 
                              display: 'inline-block', 
                              marginTop: '3px',
                              fontSize: '0.72rem', 
                              padding: '2px 6px', 
                              borderRadius: '4px', 
                              background: 'rgba(212, 175, 55, 0.15)', 
                              color: 'var(--gold-jewel)', 
                              border: '1px solid rgba(212, 175, 55, 0.3)', 
                              fontWeight: 'bold' 
                            }}>
                              {v.folio || `LR-${String(v.id).padStart(4, '0')}`}
                            </span>
                          </td>

                          {/* Tipo */}
                          <td style={tableCellStyle}>
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              fontWeight: 'bold',
                              background: v.tipo === 'corte' ? 'rgba(46, 204, 113, 0.15)' : 'rgba(52, 152, 219, 0.15)',
                              color: v.tipo === 'corte' ? '#2ecc71' : '#3498db',
                              border: `1px solid ${v.tipo === 'corte' ? 'rgba(46,204,113,0.3)' : 'rgba(52,152,219,0.3)'}`
                            }}>
                              {v.tipo === 'corte' ? '✂️ Servicio' : '🛒 Tienda'}
                            </span>
                          </td>

                          {/* Cliente */}
                          <td style={tableCellStyle}>
                            <div style={{ fontWeight: 'bold', color: '#fff' }}>{v.cliente || 'Cliente Mostrador'}</div>
                            {v.cliente_rut && (
                              <div style={{ fontSize: '0.75rem', color: '#888' }}>{formatRut(v.cliente_rut)}</div>
                            )}
                          </td>

                          {/* Atendido por */}
                          <td style={{ ...tableCellStyle, color: '#aaa' }}>
                            {v.barbero || 'Caja / Local'}
                          </td>

                          {/* Detalle */}
                          <td style={{ ...tableCellStyle, maxWidth: '300px' }}>
                            {v.tipo === 'producto' && Array.isArray(v.items) && v.items.length > 0 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {v.items.map((it, idxIt) => {
                                  const imgsIt = parseProdImages(it.imagen_url);
                                  const thumbIt = imgsIt.length > 0 ? resolveImageUrl(imgsIt[0]) : '';
                                  return (
                                    <div key={idxIt} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                      {thumbIt ? (
                                        <img
                                          src={thumbIt}
                                          alt={it.nombre}
                                          onClick={() => setPreviewGaleriaAdmin({ images: imgsIt, index: 0, title: it.nombre })}
                                          style={{ width: '34px', height: '34px', borderRadius: '6px', objectFit: 'cover', border: '1px solid rgba(212,175,55,0.45)', cursor: 'zoom-in', flexShrink: 0 }}
                                          title="Ver foto en grande"
                                          onError={e => { e.currentTarget.style.display = 'none'; }}
                                        />
                                      ) : (
                                        <div style={{ width: '34px', height: '34px', borderRadius: '6px', background: 'rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem', flexShrink: 0 }}>
                                          🛍️
                                        </div>
                                      )}
                                      <div style={{ color: '#eee', fontSize: '0.82rem', lineHeight: '1.3' }}>
                                        <strong>{it.cantidad}x</strong> {it.nombre}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div style={{ color: '#eee', whiteSpace: 'normal', lineHeight: '1.4' }}>
                                {v.items_texto || (v.items || []).map(i => i.nombre).join(', ') || 'Venta de caja'}
                              </div>
                            )}
                          </td>

                          {/* Método de Pago */}
                          <td style={tableCellStyle}>
                            <span style={{
                              display: 'inline-block',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              fontWeight: '500',
                              background: 'rgba(255,255,255,0.06)',
                              color: v.metodo_pago === 'Efectivo' ? '#2ecc71' : (v.metodo_pago === 'Transferencia' ? '#3498db' : 'var(--gold-jewel)'),
                              border: '1px solid rgba(255,255,255,0.1)'
                            }}>
                              💳 {v.metodo_pago || 'Efectivo'}
                            </span>
                          </td>

                          {/* Total */}
                          <td style={{ ...tableCellStyle, textAlign: 'right' }}>
                            <div style={{ fontSize: '1rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>
                              ${Number(v.total || 0).toLocaleString('es-CL')}
                            </div>
                            {Number(v.descuento || 0) > 0 && (
                              <div style={{ fontSize: '0.72rem', color: '#e74c3c' }}>
                                Desc. -${Number(v.descuento).toLocaleString('es-CL')}
                              </div>
                            )}
                          </td>

                          {/* Acciones */}
                          <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                            <div style={{ display: 'flex', gap: '5px', justifyContent: 'center' }}>
                              <button
                                type="button"
                                className="btn-outline-gold"
                                onClick={() => {
                                  setTicketDetalleModal({
                                    id: v.id,
                                    tipo: v.tipo,
                                    folio: v.folio,
                                    fecha_creacion: v.hora ? `${formatDateYMD()} ${v.hora}` : formatDateYMD(),
                                    cliente: v.cliente || 'Cliente Mostrador',
                                    cliente_rut: v.cliente_rut || '',
                                    cliente_telefono: v.cliente_telefono || '',
                                    cliente_email: v.cliente_email || '',
                                    barbero: v.barbero || '',
                                    detalles: (v.items || []).map(it => ({
                                      producto: it.nombre || 'Artículo / Servicio',
                                      cantidad: Number(it.cantidad) || 1,
                                      precio_unitario: Number(it.precio_unitario || it.precio || 0),
                                      imagen_url: it.imagen_url || ''
                                    })),
                                    subtotal: Number(v.subtotal || v.total || 0),
                                    descuento: Number(v.descuento || 0),
                                    total: Number(v.total || 0),
                                    metodo_pago: v.metodo_pago || 'Efectivo',
                                    estado: v.estado || 'Pagado'
                                  });
                                }}
                                style={{
                                  padding: '5px 8px',
                                  fontSize: '0.78rem',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  fontWeight: 'bold',
                                  borderRadius: '6px'
                                }}
                                title="Ver detalles y vista previa del comprobante"
                              >
                                👁️ Ver
                              </button>

                              <button
                                type="button"
                                className="btn-outline-gold"
                                onClick={() => {
                                  printThermalTicket({
                                    tipo: v.tipo || 'producto',
                                    folio: v.folio || `LR-${String(v.id).padStart(4, '0')}`,
                                    fecha: v.hora ? `${formatDateYMD()} ${v.hora}` : formatDateYMD(),
                                    cliente: v.cliente || 'Cliente Mostrador',
                                    rut: v.cliente_rut || '',
                                    telefono: v.cliente_telefono || '',
                                    barbero: v.barbero || 'Caja / Local',
                                    items: (v.items || []).map(it => ({
                                      nombre: it.nombre || 'Artículo / Servicio',
                                      cantidad: Number(it.cantidad) || 1,
                                      precio: Number(it.precio_unitario || it.precio || 0),
                                      subtotal: (Number(it.precio_unitario || it.precio || 0)) * (Number(it.cantidad) || 1)
                                    })),
                                    subtotal: Number(v.subtotal || v.total || 0),
                                    descuento: Number(v.descuento || 0),
                                    total: Number(v.total || 0),
                                    metodoPago: v.metodo_pago || 'Efectivo',
                                    estado: v.estado || 'PAGADO'
                                  });
                                }}
                                style={{
                                  padding: '5px 8px',
                                  fontSize: '0.78rem',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  fontWeight: 'bold',
                                  borderRadius: '6px'
                                }}
                                title="Imprimir boleta térmica POS-80 inmediatamente"
                              >
                                🖨️ Imprimir
                              </button>

                              <button
                                type="button"
                                onClick={() => handleEliminarVentaCaja(v)}
                                style={{
                                  padding: '5px 8px',
                                  fontSize: '0.78rem',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  fontWeight: 'bold',
                                  borderRadius: '6px',
                                  background: 'rgba(231, 76, 60, 0.15)',
                                  border: '1px solid rgba(231, 76, 60, 0.4)',
                                  color: '#e74c3c',
                                  cursor: 'pointer'
                                }}
                                title={v.tipo === 'producto' ? "Eliminar venta y devolver productos a stock" : "Anular cobro de servicio"}
                              >
                                🗑️ Eliminar
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        )}

      </div>
    );
  };

  const renderCRM = () => {
    const term = crmSearch.trim().toLowerCase();
    const clientesFiltrados = crmClientes.filter(c => {
      if (!term) return true;
      return (
        (c.nombre && c.nombre.toLowerCase().includes(term)) ||
        (c.rut && c.rut.toLowerCase().includes(term)) ||
        (c.email && c.email.toLowerCase().includes(term)) ||
        (c.telefono && c.telefono.toLowerCase().includes(term)) ||
        (c.notas_crm && c.notas_crm.toLowerCase().includes(term))
      );
    });

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
        
        {/* Cabecera y Barra de Acciones Rápidas */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
          <div>
            <h2 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.4rem', display: 'flex', alignItems: 'center', gap: '10px' }}>
              👥 Cartera de Clientes (CRM)
              <span style={{ fontSize: '0.85rem', color: '#aaa', fontWeight: 'normal', background: 'rgba(255,255,255,0.08)', padding: '3px 10px', borderRadius: '12px' }}>
                {crmClientes.length} registrados
              </span>
            </h2>
            <span style={{ fontSize: '0.82rem', color: '#aaa' }}>
              Gestión de clientes, fidelización, historial y entregas de regalos
            </span>
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', minWidth: '240px' }}>
              <input 
                type="text"
                className="input-field"
                placeholder="🔍 Buscar por nombre, RUT, teléfono..."
                value={crmSearch}
                onChange={e => setCrmSearch(e.target.value)}
                style={{ margin: 0, paddingRight: '30px', fontSize: '0.85rem' }}
              />
              {crmSearch && (
                <button 
                  onClick={() => setCrmSearch('')}
                  style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: '#888', cursor: 'pointer' }}
                >
                  ✕
                </button>
              )}
            </div>

            <button 
              className="btn-primary" 
              onClick={() => setShowNuevoClienteModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 18px', fontWeight: 'bold' }}
            >
              ➕ Crear Nuevo Cliente
            </button>
          </div>
        </div>

        {/* Panel de Configuración de Fidelización / Cuándo Regalar */}
        <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid rgba(212, 175, 55, 0.3)', borderRadius: '12px', padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <span style={{ fontSize: '1.2rem' }}>🎯</span>
              <strong style={{ color: 'var(--gold-jewel)', fontSize: '0.95rem' }}>
                Regla de Fidelización: ¿Cada cuántos cortes se entrega un premio?
              </strong>
            </div>
            <p style={{ margin: 0, color: '#aaa', fontSize: '0.8rem' }}>
              Los clientes calificarán automáticamente para un premio/decant al alcanzar esta cantidad de cortes en el mes.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.85rem', color: '#ccc', fontWeight: 'bold' }}>Regalar cada:</span>
            {[2, 3, 4, 5].map((num) => (
              <button
                key={num}
                onClick={() => handleGuardarMetaCortes(num)}
                disabled={guardandoMeta}
                style={{
                  background: metaCortesPremio === num ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                  color: metaCortesPremio === num ? '#000' : '#ccc',
                  border: '1px solid ' + (metaCortesPremio === num ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)'),
                  padding: '6px 14px',
                  borderRadius: '20px',
                  fontWeight: 'bold',
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
              >
                {num} Cortes
              </button>
            ))}

            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginLeft: '5px' }}>
              <input 
                type="number" 
                min="1" 
                max="20"
                value={metaCortesPremio}
                onChange={e => handleGuardarMetaCortes(e.target.value)}
                style={{ width: '55px', padding: '5px', borderRadius: '6px', background: '#111', color: 'var(--gold-jewel)', border: '1px solid var(--gold-jewel)', textAlign: 'center', fontWeight: 'bold' }}
                title="Personalizar número de cortes"
              />
              <span style={{ fontSize: '0.78rem', color: '#888' }}>cortes</span>
            </div>
          </div>
        </div>

        {/* Tabla CRM de Clientes */}
        <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto', boxShadow: '0 8px 25px rgba(0,0,0,0.5)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ background: 'rgba(255,255,255,0.04)' }}>
                <th style={tableHeaderStyle}>Cliente</th>
                <th style={tableHeaderStyle}>WhatsApp / Contacto</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Cortes & Meta ({metaCortesPremio})</th>
                <th style={tableHeaderStyle}>Notas CRM</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Acciones y Regalo</th>
              </tr>
            </thead>
            <tbody>
              {clientesFiltrados.map((c, i) => {
                const cortesAcum = Number(c.cortes_acumulados || 0);
                const cortesMes = Number(c.cortes_mes || 0);
                const meta = metaCortesPremio || 3;
                const calificaPremio = cortesAcum >= meta;

                return (
                  <tr key={c.id} style={{ background: i % 2 === 0 ? 'rgba(20, 20, 20, 0.7)' : 'transparent', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td style={{ ...tableCellStyle, fontWeight: 'bold' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '1.2rem' }}>👤</span>
                        <div>
                          <div style={{ color: '#fff' }}>{c.nombre}</div>
                          {c.telefono && <small style={{ color: 'var(--gold-jewel)', fontSize: '0.78rem' }}>📱 {c.telefono}</small>}
                        </div>
                      </div>
                    </td>
                    <td style={tableCellStyle}>
                      <div style={{ color: '#ccc' }}>{c.email || 'Sin correo'}</div>
                      <small style={{ color: '#aaa' }}>{c.telefono || 'Sin teléfono'}</small>
                    </td>
                    <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                          <button 
                            type="button"
                            onClick={(e) => handleAjustarCortesRapido(e, c, -1)}
                            title="Restar 1 corte acumulado (-1)"
                            style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', borderRadius: '4px', width: '24px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 'bold' }}
                          >
                            -
                          </button>
                          
                          <span style={{ 
                            fontWeight: 'bold', 
                            color: calificaPremio ? '#2ecc71' : 'var(--gold-jewel)', 
                            fontSize: '1rem',
                            minWidth: '55px',
                            textAlign: 'center'
                          }}>
                            {calificaPremio ? '🟢' : '💈'} {cortesAcum}/{meta}
                          </span>

                          <button 
                            type="button"
                            onClick={(e) => handleAjustarCortesRapido(e, c, 1)}
                            title="Sumar 1 corte acumulado (+1)"
                            style={{ background: 'rgba(212,175,55,0.2)', border: '1px solid var(--gold-jewel)', color: 'var(--gold-jewel)', borderRadius: '4px', width: '24px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 'bold' }}
                          >
                            +
                          </button>
                        </div>

                        {calificaPremio ? (
                          <button 
                            className="btn-primary" 
                            style={{ padding: '3px 8px', fontSize: '0.72rem', background: 'var(--gold-jewel)', color: '#000', fontWeight: 'bold', borderRadius: '12px', marginTop: '2px' }} 
                            onClick={() => { setClientePremio(c); setPremioModalTipo('decant'); setShowPremioModal(true); }}
                            title="El cliente cumplió la meta de cortes. Entregar premio ganado."
                          >
                            🎁 Entregar Premio
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.72rem', color: '#888' }}>
                            Faltan {Math.max(0, meta - cortesAcum)} para regalo {cortesMes > 0 ? `(${cortesMes} este mes)` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={tableCellStyle}>
                      <textarea 
                        className="input-field" 
                        style={{ height: '38px', width: '220px', margin: 0, fontSize: '0.78rem', resize: 'vertical' }} 
                        defaultValue={c.notas_crm} 
                        placeholder="Escribir preferencias o notas..."
                        onBlur={e => { if(e.target.value !== c.notas_crm) guardarNotasCRM(c.id, e.target.value); }} 
                      />
                    </td>
                    <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', flexWrap: 'nowrap' }}>
                        <button 
                          onClick={() => abrirEditarCliente(c)}
                          style={{
                            background: 'rgba(52, 152, 219, 0.15)',
                            color: '#3498db',
                            border: '1px solid rgba(52, 152, 219, 0.4)',
                            borderRadius: '6px',
                            padding: '5px 8px',
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                            fontWeight: 'bold',
                            whiteSpace: 'nowrap'
                          }}
                          title="Editar ficha completa y cortes del cliente"
                        >
                          ✏️ Editar
                        </button>
                        <button 
                          onClick={() => { setClientePremio(c); setPremioModalTipo('decant'); setShowPremioModal(true); }}
                          style={{
                            background: 'rgba(155, 89, 182, 0.2)',
                            color: '#bb86fc',
                            border: '1px solid #bb86fc',
                            borderRadius: '6px',
                            padding: '5px 8px',
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                            fontWeight: 'bold',
                            whiteSpace: 'nowrap',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                          title="Dar un regalo rápido o atención VIP a este cliente"
                        >
                          🎁 Regalo
                        </button>
                        <button 
                          className="btn-outline-gold" 
                          style={{ fontSize: '0.75rem', padding: '5px 8px', whiteSpace: 'nowrap' }} 
                          onClick={() => abrirHistorialCRM(c)}
                          title="Ver historial de visitas y premios recibidos"
                        >
                          👁️ Historial
                        </button>
                        <button 
                          onClick={() => setClienteAEliminar(c)}
                          style={{
                            background: 'rgba(231, 76, 60, 0.15)',
                            color: '#e74c3c',
                            border: '1px solid rgba(231, 76, 60, 0.4)',
                            borderRadius: '6px',
                            padding: '5px 8px',
                            fontSize: '0.75rem',
                            cursor: 'pointer',
                            fontWeight: 'bold',
                            whiteSpace: 'nowrap',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '3px'
                          }}
                          title="Eliminar cliente del CRM"
                        >
                          🗑️ Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {clientesFiltrados.length === 0 && (
                <tr>
                  <td colSpan="5" style={{ ...tableCellStyle, textAlign: 'center', padding: '30px', color: '#888' }}>
                    {crmSearch ? `No se encontraron clientes que coincidan con "${crmSearch}".` : 'No hay clientes registrados en el CRM.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

      </div>
    );
  };

  const renderCalendario = () => {
    // Horarios de 10:00 a 20:30
    const horas = [];
    for (let h = 10; h <= 20; h++) {
      horas.push(`${String(h).padStart(2, '0')}:00`);
      if (h < 20) horas.push(`${String(h).padStart(2, '0')}:30`);
    }

    // Filtrar trabajadores
    const trabajadoresFiltrados = trabajadores.filter(t => filtroBarberoCal === '' || String(t.id) === String(filtroBarberoCal));

    const getCitaParaFechaHora = (fecha, barberoId, hora) => {
      return citasCalendario.find(c => c.fecha === fecha && (String(c.trabajador_id) === String(barberoId) || c.trabajador === trabajadores.find(t => String(t.id) === String(barberoId))?.nombre) && c.hora.startsWith(hora));
    };

    const getCitasParaFechaFiltered = (fecha) => {
      return citasCalendario.filter(c => c.fecha === fecha && (filtroBarberoCal === '' || String(c.trabajador_id) === String(filtroBarberoCal) || c.trabajador === trabajadores.find(t => String(t.id) === String(filtroBarberoCal))?.nombre));
    };

    const formatearPeriodoActual = () => {
      const [y, m, d] = fechaCalendario.split('-').map(Number);
      const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
      const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
      const fechaObj = new Date(y, m - 1, d, 12, 0, 0);

      if (vistaCalendario === 'dia') {
        const diaNom = dias[fechaObj.getDay()];
        const mesNom = meses[fechaObj.getMonth()];
        const esHoy = fechaCalendario === hoyStr;
        const esPasado = fechaCalendario < hoyStr;
        return {
          titulo: `${diaNom}, ${d} de ${mesNom} ${y}`,
          subtitulo: esHoy ? 'Hoy (En curso)' : (esPasado ? 'Día Pasado (Historial)' : 'Día Futuro (Programado)'),
          badge: esHoy ? 'hoy' : (esPasado ? 'pasado' : 'futuro')
        };
      }
      if (vistaCalendario === 'semana') {
        const monday = getStartOfWeekDate(fechaCalendario);
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        const esSemanaActual = monday <= new Date() && sunday >= new Date();
        return {
          titulo: `Semana del ${monday.getDate()} de ${meses[monday.getMonth()]} al ${sunday.getDate()} de ${meses[sunday.getMonth()]} ${sunday.getFullYear()}`,
          subtitulo: esSemanaActual ? 'Semana Actual en Curso' : (sunday < new Date() ? 'Semana Pasada (Historial)' : 'Semana Futura (Programada)'),
          badge: esSemanaActual ? 'hoy' : (sunday < new Date() ? 'pasado' : 'futuro')
        };
      }
      if (vistaCalendario === 'mes') {
        const mesActual = new Date().getMonth();
        const anioActual = new Date().getFullYear();
        const esMesActual = (m - 1) === mesActual && y === anioActual;
        return {
          titulo: `${meses[fechaObj.getMonth()]} ${y}`,
          subtitulo: esMesActual ? 'Mes Actual' : ((y < anioActual || (y === anioActual && (m - 1) < mesActual)) ? 'Mes Pasado (Historial)' : 'Mes Futuro'),
          badge: esMesActual ? 'hoy' : ((y < anioActual || (y === anioActual && (m - 1) < mesActual)) ? 'pasado' : 'futuro')
        };
      }
      return { titulo: fechaCalendario, subtitulo: '', badge: '' };
    };

    const periodoInfo = formatearPeriodoActual();

    // RENDER VISTA DÍA
    const renderGridDia = () => {
      if (trabajadoresFiltrados.length === 0) {
        return (
          <div style={{ color: '#aaa', textAlign: 'center', padding: '40px' }}>
            💈 No hay barberos activos o no coinciden con el filtro seleccionado.
          </div>
        );
      }

      const esPasadoDia = fechaCalendario < hoyStr;

      return (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? `52px repeat(${trabajadoresFiltrados.length}, minmax(138px, 1fr))` : `80px repeat(${trabajadoresFiltrados.length}, minmax(170px, 1fr))`, gap: isMobile ? '6px' : '10px', minWidth: isMobile ? (trabajadoresFiltrados.length <= 1 ? '100%' : `${trabajadoresFiltrados.length * 145 + 55}px`) : '700px' }}>
          {/* Header */}
          <div style={{ fontWeight: 'bold', color: 'var(--text-secondary)', textAlign: 'right', paddingRight: '12px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', fontSize: '0.85rem' }}>
            HORA
          </div>
          {trabajadoresFiltrados.map(b => (
            <div key={b.id} style={{ fontWeight: 'bold', color: 'var(--gold-jewel)', textAlign: 'center', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(212,175,55,0.3)', padding: '12px 10px', borderRadius: '10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--gold-jewel)', color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '0.85rem' }}>
                {b.nombre.substring(0, 2).toUpperCase()}
              </div>
              <span style={{ fontSize: '0.92rem' }}>{b.nombre}</span>
            </div>
          ))}

          {/* Time Slots */}
          {horas.map(hora => (
            <React.Fragment key={hora}>
              <div style={{ color: '#aaa', textAlign: 'right', paddingRight: '12px', fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                {hora}
              </div>
              {trabajadoresFiltrados.map(barbero => {
                const citasSlot = citasCalendario.filter(c => 
                  c.fecha === fechaCalendario && 
                  (String(c.trabajador_id) === String(barbero.id) || c.trabajador === barbero.nombre) && 
                  c.hora.startsWith(hora)
                );

                return (
                  <div
                    key={`${barbero.id}-${hora}`}
                    style={{
                      minHeight: '75px',
                      background: citasSlot.length > 0 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.01)',
                      border: citasSlot.length > 0 ? '1px solid rgba(212,175,55,0.3)' : '1px dashed #282828',
                      borderRadius: '10px',
                      padding: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                      justifyContent: 'center',
                      position: 'relative',
                      cursor: 'pointer',
                      transition: 'transform 0.15s ease, box-shadow 0.15s ease'
                    }}
                    onClick={() => {
                      if (citasSlot.length === 0) {
                        abrirModalNuevaCita(fechaCalendario, hora, barbero.id);
                      }
                    }}
                  >
                    {citasSlot.map((cita, idx) => {
                      const esCompletada = cita?.estado === 'Completada';
                      const esEsperandoPago = cita?.estado === 'Terminado_Esperando_Pago';
                      const esCancelada = cita?.estado === 'Cancelada';
                      const esPendiente = cita && !esCompletada && !esEsperandoPago && !esCancelada;

                      let itemBg = 'rgba(212, 175, 55, 0.12)';
                      let itemBorder = '1px solid var(--gold-jewel)';
                      if (esCompletada) {
                        itemBg = 'rgba(46, 204, 113, 0.15)';
                        itemBorder = '1px solid #2ecc71';
                      } else if (esEsperandoPago) {
                        itemBg = 'rgba(243, 156, 18, 0.2)';
                        itemBorder = '1px solid #f39c12';
                      } else if (esCancelada) {
                        itemBg = 'rgba(100, 100, 100, 0.15)';
                        itemBorder = '1px solid #555';
                      } else if (esPasadoDia) {
                        itemBg = 'rgba(231, 76, 60, 0.12)';
                        itemBorder = '1px solid #e74c3c';
                      }

                      return (
                        <div
                          key={cita.id || idx}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCitaDetalleModal(cita);
                          }}
                          style={{
                            background: itemBg,
                            border: itemBorder,
                            borderRadius: '8px',
                            padding: '6px 8px',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; }}
                          onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                            <strong style={{ fontSize: '0.82rem', color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              👤 {cita.cliente}
                            </strong>
                            <span style={{ fontSize: '0.72rem', fontWeight: 'bold', color: esCompletada ? '#2ecc71' : 'var(--gold-jewel)' }}>
                              ${Number(cita.total_pagado || cita.subtotal || 14000).toLocaleString('es-CL')}
                            </span>
                          </div>
                          {cita.servicios_nombres && (
                            <div style={{ fontSize: '0.7rem', color: '#bbb', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              ✂️ {cita.servicios_nombres}
                            </div>
                          )}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '3px' }}>
                            <span style={{
                              fontSize: '0.68rem',
                              padding: '1px 5px',
                              borderRadius: '4px',
                              fontWeight: 'bold',
                              background: esCompletada ? 'rgba(46, 204, 113, 0.2)' : (esEsperandoPago ? 'rgba(243, 156, 18, 0.2)' : (esCancelada ? 'rgba(100,100,100,0.3)' : (esPasadoDia ? 'rgba(231,76,60,0.2)' : 'rgba(212,175,55,0.2)'))),
                              color: esCompletada ? '#2ecc71' : (esEsperandoPago ? '#f39c12' : (esCancelada ? '#888' : (esPasadoDia ? '#e74c3c' : 'var(--gold-jewel)')))
                            }}>
                              {esCompletada ? `✅ ${cita.metodo_pago || 'Pagada'}` : (esEsperandoPago ? '🔔 Esperando' : (esCancelada ? '❌ Cancelada' : '⏳ Pendiente'))}
                            </span>
                            <span style={{ fontSize: '0.68rem', color: '#aaa' }}>{cita.hora?.slice(0, 5)}</span>
                          </div>
                        </div>
                      );
                    })}

                    {citasSlot.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          abrirModalNuevaCita(fechaCalendario, hora, barbero.id);
                        }}
                        style={{
                          background: 'transparent',
                          border: '1px dashed rgba(255,255,255,0.15)',
                          color: '#888',
                          fontSize: '0.68rem',
                          borderRadius: '4px',
                          padding: '2px',
                          cursor: 'pointer',
                          textAlign: 'center',
                          marginTop: '2px'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--gold-jewel)'; e.currentTarget.style.color = 'var(--gold-jewel)'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.15)'; e.currentTarget.style.color = '#888'; }}
                      >
                        + Agregar otra
                      </button>
                    )}

                    {citasSlot.length === 0 && (
                      <div style={{ textAlign: 'center', color: '#555', fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                        <span>+</span>
                        <span>{esPasadoDia ? 'Registrar Cita Pasada' : 'Agendar'}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      );
    };

    // RENDER VISTA SEMANA
    const renderGridSemana = () => {
      const monday = getStartOfWeekDate(fechaCalendario);
      const diasSemana = Array.from({ length: 7 }, (_, i) => {
        const dStr = new Date(monday);
        dStr.setDate(monday.getDate() + i);
        return toYMD(dStr);
      });
      const nombresDias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

      return (
        <div style={{ display: 'grid', gridTemplateColumns: `80px repeat(7, minmax(130px, 1fr))`, gap: '8px', minWidth: '850px' }}>
          {/* Header */}
          <div style={{ fontWeight: 'bold', color: 'var(--text-secondary)', textAlign: 'right', paddingRight: '12px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', fontSize: '0.85rem' }}>
            HORA
          </div>
          {diasSemana.map((fecha, i) => {
            const esHoy = fecha === hoyStr;
            const esPasado = fecha < hoyStr;
            const citasDelDia = getCitasParaFechaFiltered(fecha);
            const totalCortesDia = citasDelDia.filter(c => c.estado === 'Completada').length;

            return (
              <div
                key={fecha}
                style={{
                  fontWeight: 'bold',
                  textAlign: 'center',
                  background: esHoy ? 'linear-gradient(135deg, rgba(212,175,55,0.25), rgba(0,0,0,0.7))' : 'rgba(255,255,255,0.04)',
                  border: esHoy ? '2px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
                  padding: '10px 6px',
                  borderRadius: '10px'
                }}
              >
                <div style={{ color: esHoy ? 'var(--gold-jewel)' : '#fff', fontSize: '0.9rem' }}>
                  {nombresDias[i]}
                </div>
                <div style={{ fontSize: '0.78rem', color: esHoy ? 'var(--gold-jewel)' : '#aaa', marginTop: '2px' }}>
                  {fecha.slice(8, 10)}/{fecha.slice(5, 7)}
                </div>
                <div style={{ fontSize: '0.68rem', marginTop: '4px', display: 'flex', justifyContent: 'center', gap: '4px' }}>
                  {esHoy && <span style={{ background: 'var(--gold-jewel)', color: '#000', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>Hoy</span>}
                  {esPasado && <span style={{ background: 'rgba(255,255,255,0.1)', color: '#aaa', padding: '1px 5px', borderRadius: '4px' }}>Pasado</span>}
                  {totalCortesDia > 0 && <span style={{ background: 'rgba(46,204,113,0.2)', color: '#2ecc71', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>✂️ {totalCortesDia}</span>}
                </div>
              </div>
            );
          })}

          {/* Time Rows */}
          {horas.map(hora => (
            <React.Fragment key={hora}>
              <div style={{ color: '#aaa', textAlign: 'right', paddingRight: '12px', fontSize: '0.82rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                {hora}
              </div>
              {diasSemana.map(fecha => {
                const citasHora = getCitasParaFechaFiltered(fecha).filter(c => c.hora.startsWith(hora));
                const esPasado = fecha < hoyStr;

                return (
                  <div
                    key={`${fecha}-${hora}`}
                    style={{
                      minHeight: '65px',
                      background: citasHora.length > 0 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.01)',
                      border: citasHora.length > 0 ? '1px solid rgba(212,175,55,0.3)' : '1px dashed #282828',
                      borderRadius: '8px',
                      padding: '4px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                      cursor: 'pointer',
                      position: 'relative'
                    }}
                    onClick={() => {
                      abrirModalNuevaCita(fecha, hora, filtroBarberoCal || (trabajadores[0]?.id || ''));
                    }}
                  >
                    {citasHora.map((cita, idx) => {
                      const esCompletada = cita.estado === 'Completada';
                      const esEsperandoPago = cita.estado === 'Terminado_Esperando_Pago';
                      return (
                        <div
                          key={idx}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCitaDetalleModal(cita);
                          }}
                          style={{
                            background: esCompletada ? 'rgba(46, 204, 113, 0.18)' : (esEsperandoPago ? 'rgba(243, 156, 18, 0.2)' : 'rgba(212, 175, 55, 0.15)'),
                            borderLeft: `3px solid ${esCompletada ? '#2ecc71' : (esEsperandoPago ? '#f39c12' : 'var(--gold-jewel)')}`,
                            borderRadius: '4px',
                            padding: '4px 6px',
                            fontSize: '0.72rem',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.02)'; }}
                          onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; }}
                        >
                          <div style={{ fontWeight: 'bold', color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {cita.cliente}
                          </div>
                          <div style={{ color: '#aaa', fontSize: '0.68rem', marginTop: '1px' }}>
                            💈 {cita.trabajador}
                          </div>
                        </div>
                      );
                    })}

                    {citasHora.length === 0 && (
                      <div
                        style={{
                          height: '100%',
                          minHeight: '40px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#666',
                          fontSize: '0.75rem',
                          pointerEvents: 'none'
                        }}
                      >
                        + Agendar
                      </div>
                    )}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      );
    };

    // RENDER VISTA MES
    const renderGridMes = () => {
      const [y, m] = fechaCalendario.split('-').map(Number);
      const startOfMonth = new Date(y, m - 1, 1, 12, 0, 0);
      const endOfMonth = new Date(y, m, 0, 12, 0, 0);

      const offset = startOfMonth.getDay() === 0 ? 6 : startOfMonth.getDay() - 1; // 0 Lunes
      const totalDays = endOfMonth.getDate();

      const daysArray = Array.from({ length: 42 }, (_, i) => {
        const diaNum = i - offset + 1;
        if (diaNum > 0 && diaNum <= totalDays) {
          const dStr = new Date(y, m - 1, diaNum, 12, 0, 0);
          return { valid: true, date: toYMD(dStr), num: diaNum };
        }
        return { valid: false };
      });

      const nombresDias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

      return (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(7, minmax(130px, 1fr))`, gap: '8px', minWidth: '850px' }}>
          {/* Day Names Header */}
          {nombresDias.map(d => (
            <div key={d} style={{ fontWeight: 'bold', color: 'var(--gold-jewel)', textAlign: 'center', padding: '10px 4px', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', fontSize: '0.85rem' }}>
              {d}
            </div>
          ))}

          {/* Calendar Cells */}
          {daysArray.map((diaInfo, i) => {
            if (!diaInfo.valid) {
              return <div key={i} style={{ minHeight: '110px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.02)' }}></div>;
            }

            const citasDia = getCitasParaFechaFiltered(diaInfo.date);
            const esHoy = diaInfo.date === hoyStr;
            const citasCompletadas = citasDia.filter(c => c.estado === 'Completada');
            const totalIngresosDia = citasCompletadas.reduce((acc, c) => acc + Number(c.total_pagado || c.subtotal || 0), 0);

            return (
              <div
                key={i}
                style={{
                  minHeight: '120px',
                  background: esHoy ? 'linear-gradient(135deg, rgba(212, 175, 55, 0.12), rgba(0,0,0,0.5))' : 'rgba(255,255,255,0.02)',
                  border: esHoy ? '2px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '10px',
                  padding: '8px',
                  display: 'flex',
                  flexDirection: 'column',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--gold-jewel)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = esHoy ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.08)'; }}
                onClick={() => {
                  abrirModalNuevaCita(diaInfo.date);
                }}
              >
                {/* Header of the Day */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <div style={{
                    width: '26px',
                    height: '26px',
                    borderRadius: '50%',
                    background: esHoy ? 'var(--gold-jewel)' : 'transparent',
                    color: esHoy ? '#000' : '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 'bold',
                    fontSize: '0.85rem'
                  }}>
                    {diaInfo.num}
                  </div>
                  {citasDia.length > 0 && (
                    <span style={{ fontSize: '0.68rem', background: 'rgba(46, 204, 113, 0.2)', color: '#2ecc71', padding: '1px 6px', borderRadius: '10px', fontWeight: 'bold' }}>
                      ✂️ {citasDia.length}
                    </span>
                  )}
                </div>

                {/* Day Revenue if completed */}
                {totalIngresosDia > 0 && (
                  <div style={{ fontSize: '0.68rem', color: '#2ecc71', fontWeight: 'bold', marginBottom: '4px', textAlign: 'right' }}>
                    ${totalIngresosDia.toLocaleString('es-CL')}
                  </div>
                )}

                {/* Appointment Chips List */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px', overflowY: 'auto', maxHeight: '75px' }}>
                  {citasDia.map((c, idx) => {
                    const esComp = c.estado === 'Completada';
                    return (
                      <div
                        key={idx}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCitaDetalleModal(c);
                        }}
                        style={{
                          fontSize: '0.68rem',
                          background: esComp ? 'rgba(46, 204, 113, 0.2)' : 'rgba(212, 175, 55, 0.2)',
                          borderLeft: `2px solid ${esComp ? '#2ecc71' : 'var(--gold-jewel)'}`,
                          padding: '2px 4px',
                          borderRadius: '3px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          color: '#fff'
                        }}
                        title={`${c.hora.substring(0,5)} - ${c.cliente} (${c.trabajador})`}
                      >
                        {c.hora.substring(0, 5)} {c.cliente}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      );
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
        
        {/* Main Toolbar Header */}
        <div style={{ background: 'rgba(26, 26, 26, 0.85)', backdropFilter: 'blur(10px)', padding: '18px 22px', borderRadius: '14px', border: '1px solid rgba(212,175,55,0.3)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
            
            {/* Title & Stats */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ width: '42px', height: '42px', borderRadius: '10px', background: 'rgba(212,175,55,0.15)', border: '1px solid var(--gold-jewel)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.4rem' }}>
                💈
              </div>
              <div>
                <h2 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.4rem', letterSpacing: '0.5px' }}>
                  Calendario Interactivo
                </h2>
                <div style={{ fontSize: '0.82rem', color: '#aaa', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>{periodoInfo.titulo}</span>
                  <span style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontWeight: 'bold',
                    background: periodoInfo.badge === 'hoy' ? 'rgba(212,175,55,0.2)' : (periodoInfo.badge === 'pasado' ? 'rgba(255,255,255,0.1)' : 'rgba(46,204,113,0.2)'),
                    color: periodoInfo.badge === 'hoy' ? 'var(--gold-jewel)' : (periodoInfo.badge === 'pasado' ? '#bbb' : '#2ecc71')
                  }}>
                    {periodoInfo.subtitulo}
                  </span>
                </div>
              </div>
            </div>

            {/* View Selector Buttons (Día, Semana, Mes) */}
            <div style={{ display: 'flex', background: '#141414', padding: '4px', borderRadius: '10px', border: '1px solid rgba(212,175,55,0.4)', gap: '4px' }}>
              {[
                { id: 'dia', label: '📅 Día' },
                { id: 'semana', label: '🗓️ Semana' },
                { id: 'mes', label: '📆 Mes' }
              ].map(v => {
                const isActive = vistaCalendario === v.id;
                return (
                  <button
                    key={v.id}
                    onClick={() => {
                      setVistaCalendario(v.id);
                      cargarCalendario(fechaCalendario, v.id);
                    }}
                    style={{
                      padding: '8px 18px',
                      background: isActive ? 'linear-gradient(135deg, var(--gold-jewel), #b8860b)' : 'transparent',
                      color: isActive ? '#000' : '#ccc',
                      border: 'none',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontWeight: 'bold',
                      fontSize: '0.85rem',
                      boxShadow: isActive ? '0 0 12px rgba(212,175,55,0.4)' : 'none',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>

            {/* Action Buttons */}
            <button
              className="btn-primary"
              style={{ padding: '10px 20px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}
              onClick={() => abrirModalNuevaCita(fechaCalendario)}
            >
              <span>➕</span> Nueva Cita
            </button>

          </div>

          {/* Navigation & Filter Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
            
            {/* Period Navigation Buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={() => cambiarPeriodoCalendario(-1)}
                className="btn-outline-gold"
                style={{ padding: '6px 14px', fontSize: '0.85rem' }}
                title="Periodo anterior"
              >
                ◀ Anterior
              </button>
              <button
                type="button"
                onClick={irAHoy}
                style={{
                  padding: '6px 14px',
                  background: fechaCalendario === hoyStr ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                  color: fechaCalendario === hoyStr ? '#000' : '#fff',
                  border: '1px solid var(--gold-jewel)',
                  borderRadius: '6px',
                  fontWeight: 'bold',
                  fontSize: '0.82rem',
                  cursor: 'pointer'
                }}
              >
                📍 Hoy
              </button>
              <button
                type="button"
                onClick={() => cambiarPeriodoCalendario(1)}
                className="btn-outline-gold"
                style={{ padding: '6px 14px', fontSize: '0.85rem' }}
                title="Siguiente periodo"
              >
                Siguiente ▶
              </button>
            </div>

            {/* Date Picker & Barber Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Fecha:</span>
                <input
                  type="date"
                  min="2024-01-01"
                  max="2035-12-31"
                  className="input-field"
                  style={{ margin: 0, padding: '7px 12px', fontSize: '0.85rem' }}
                  value={fechaCalendario}
                  onChange={e => {
                    setFechaCalendario(e.target.value);
                    cargarCalendario(e.target.value, vistaCalendario);
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Barbero:</span>
                <select
                  className="input-field"
                  style={{ margin: 0, padding: '7px 12px', fontSize: '0.85rem' }}
                  value={filtroBarberoCal}
                  onChange={e => setFiltroBarberoCal(e.target.value)}
                >
                  <option value="">💈 Todos los Barberos</option>
                  {trabajadores.map(t => (
                    <option key={t.id} value={t.id}>{t.nombre}</option>
                  ))}
                </select>
              </div>

              {/* Total Appointments Counter */}
              <div style={{ background: 'rgba(255,255,255,0.06)', padding: '6px 14px', borderRadius: '8px', fontSize: '0.82rem', border: '1px solid rgba(255,255,255,0.1)' }}>
                <strong style={{ color: 'var(--gold-jewel)' }}>{citasCalendario.length}</strong> Cita(s) en periodo
              </div>
            </div>

          </div>

          {/* Selector Rápido de Barbero en Móvil */}
          {isMobile && trabajadores.length > 0 && (
            <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px', WebkitOverflowScrolling: 'touch' }}>
              <button
                type="button"
                onClick={() => setFiltroBarberoCal('')}
                style={{
                  padding: '6px 12px',
                  borderRadius: '20px',
                  border: filtroBarberoCal === '' ? '1.5px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.15)',
                  background: filtroBarberoCal === '' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.05)',
                  color: filtroBarberoCal === '' ? '#000' : '#ddd',
                  fontWeight: 'bold',
                  fontSize: '0.78rem',
                  whiteSpace: 'nowrap',
                  cursor: 'pointer'
                }}
              >
                💈 Todos
              </button>
              {trabajadores.map(t => {
                const activeB = String(filtroBarberoCal) === String(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFiltroBarberoCal(String(t.id))}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '20px',
                      border: activeB ? '1.5px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.15)',
                      background: activeB ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.05)',
                      color: activeB ? '#000' : '#ddd',
                      fontWeight: 'bold',
                      fontSize: '0.78rem',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer'
                    }}
                  >
                    ✂️ {t.nombre}
                  </button>
                );
              })}
            </div>
          )}

        </div>

        {/* Main Grid Viewport */}
        <div style={{ background: 'rgba(20, 20, 20, 0.75)', backdropFilter: 'blur(10px)', borderRadius: '14px', border: '1px solid #333', overflowX: 'auto', padding: isMobile ? '10px 8px' : '18px' }}>
          {vistaCalendario === 'dia' && renderGridDia()}
          {vistaCalendario === 'semana' && renderGridSemana()}
          {vistaCalendario === 'mes' && renderGridMes()}
        </div>

      </div>
    );
  };

  // --- RENDERERS ---
  const renderDashboard = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '18px' : '30px', animation: 'fadeIn 0.3s ease-in' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <h2 style={{ margin: 0, color: 'var(--gold-jewel)' }}>Vista General</h2>
        {isMobile && (
          <button
            type="button"
            className="btn-primary"
            style={{ padding: '8px 14px', fontSize: '0.82rem', fontWeight: 'bold' }}
            onClick={() => { setTab('calendario'); abrirModalNuevaCita(fechaCalendario); }}
          >
            ➕ Agendar Cita
          </button>
        )}
      </div>
      
      {/* Metrics Row Hoy */}
      <div style={{ display: isMobile ? 'grid' : 'flex', gridTemplateColumns: isMobile ? '1fr 1fr' : undefined, gap: isMobile ? '10px' : '20px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'linear-gradient(135deg, rgba(212, 175, 55, 0.15), rgba(0,0,0,0.5))', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid var(--gold-jewel)', borderRadius: '12px' }}>
          <div style={{ color: 'var(--gold-jewel)', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Ingresos Brutos (Hoy)</div>
          <div style={{ fontSize: isMobile ? '1.35rem' : '2.5rem', fontWeight: 'bold' }}>${Number(metrics.ingresos_totales).toLocaleString('es-CL')}</div>
          <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: '#888', marginTop: '6px' }}>Tienda + Cortes</div>
        </div>
        <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
          <div style={{ color: '#aaa', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Citas Atendidas</div>
          <div style={{ fontSize: isMobile ? '1.35rem' : '2.5rem', fontWeight: 'bold' }}>{metrics.citas_atendidas}</div>
          <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: 'var(--green-emerald-light)', marginTop: '6px' }}>Hoy</div>
        </div>
        <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
          <div style={{ color: '#aaa', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Ventas Tienda</div>
          <div style={{ fontSize: isMobile ? '1.35rem' : '2.5rem', fontWeight: 'bold' }}>${Number(metrics.ventas_tienda).toLocaleString('es-CL')}</div>
          <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: '#888', marginTop: '6px' }}>{metrics.total_pedidos} Pedidos</div>
        </div>
        <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
          <div style={{ color: '#aaa', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Decants Entregados</div>
          <div style={{ fontSize: isMobile ? '1.35rem' : '2.5rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>{metrics.decants_mes}</div>
          <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: '#888', marginTop: '6px' }}>Premios VIP mes</div>
        </div>
      </div>

      {/* Monthly Metrics Row */}
      <div style={{ display: isMobile ? 'grid' : 'flex', gridTemplateColumns: isMobile ? '1fr' : undefined, gap: isMobile ? '10px' : '20px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 16px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
          <div style={{ color: 'var(--green-emerald-light)', fontSize: isMobile ? '0.75rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '6px' }}>Ingresos del Mes</div>
          <div style={{ fontSize: isMobile ? '1.6rem' : '2.5rem', fontWeight: 'bold' }}>${Number(metrics.ingresos_mes || 0).toLocaleString('es-CL')}</div>
          <div style={{ fontSize: '0.8rem', color: '#888', marginTop: '6px' }}>Tienda + Cortes (Mes actual)</div>
        </div>
        <div style={{ display: isMobile ? 'grid' : 'contents', gridTemplateColumns: isMobile ? '1fr 1fr' : undefined, gap: isMobile ? '10px' : undefined }}>
          <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
            <div style={{ color: 'var(--gold-jewel)', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Barbero del Mes</div>
            <div style={{ fontSize: isMobile ? '1.15rem' : '1.8rem', fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{metrics.top_barbero || '-'}</div>
            <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: '#888', marginTop: '6px' }}>{metrics.top_barbero_cortes || 0} cortes</div>
          </div>
          <div style={{ flex: 1, minWidth: isMobile ? '0' : '220px', background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '14px 12px' : '25px', border: '1px solid #333', borderRadius: '12px' }}>
            <div style={{ color: '#aaa', fontSize: isMobile ? '0.72rem' : '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Cliente del Mes</div>
            <div style={{ fontSize: isMobile ? '1.15rem' : '1.8rem', fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{metrics.top_cliente || '-'}</div>
            <div style={{ fontSize: isMobile ? '0.72rem' : '0.85rem', color: '#888', marginTop: '6px' }}>{metrics.top_cliente_citas || 0} visitas</div>
          </div>
        </div>
      </div>

      {/* CHART */}
      <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', padding: isMobile ? '14px' : '20px', minHeight: isMobile ? '280px' : '350px' }}>
         <h3 style={{ margin: '0 0 15px 0', color: '#fff', fontSize: isMobile ? '1rem' : '1.15rem' }}>Ingresos Diarios (Últimos 7 días)</h3>
         {(!chartData || !Array.isArray(chartData) || chartData.length === 0) ? (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '220px', color: '#888' }}>
               No hay datos registrados en los últimos 7 días.
            </div>
         ) : (
            <div style={{ width: '100%', height: isMobile ? '220px' : '260px' }}>
              <ResponsiveContainer width="100%" height={isMobile ? 220 : 260}>
                 <LineChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                    <XAxis dataKey="fecha" stroke="#888" tick={{fill: '#888', fontSize: isMobile ? 10 : 12}} />
                    <YAxis stroke="#888" tick={{fill: '#888', fontSize: isMobile ? 10 : 12}} tickFormatter={(value) => `$${value/1000}k`} width={45} />
                    <Tooltip 
                       contentStyle={{ backgroundColor: '#111', border: '1px solid var(--gold-jewel)', borderRadius: '8px' }}
                       itemStyle={{ color: 'var(--gold-jewel)' }}
                       formatter={(value) => [`$${Number(value).toLocaleString('es-CL')}`, 'Ingresos']}
                    />
                    <Line type="monotone" dataKey="total" stroke="var(--gold-jewel)" strokeWidth={3} dot={{ fill: 'var(--gold-jewel)', r: 4 }} activeDot={{ r: 7 }} />
                 </LineChart>
              </ResponsiveContainer>
            </div>
         )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2fr 1fr', gap: isMobile ? '18px' : '30px' }}>
        {/* Agenda Table */}
        <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <h3 style={{ margin: 0, color: '#fff' }}>Agenda del Día</h3>
            <div style={{ display: 'flex', gap: '10px' }}>
              <select className="input-field" style={{ margin: 0, padding: '5px' }} value={filtroBarberoDashboard} onChange={e => setFiltroBarberoDashboard(e.target.value)} id="agenda-filter">
                <option value="">Todos los Barberos</option>
                {[...new Set((citasCalendario || []).map(c => c.trabajador).filter(Boolean))].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          </div>
          <div style={{ overflowX: 'auto', maxHeight: '400px', overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={tableHeaderStyle}>Hora</th>
                  <th style={tableHeaderStyle}>Cliente</th>
                  <th style={tableHeaderStyle}>Barbero</th>
                  <th style={tableHeaderStyle}>Estado</th>
                </tr>
              </thead>
              <tbody id="agenda-tbody">
                {(citasCalendario || []).filter(c => filtroBarberoDashboard === '' || c.trabajador === filtroBarberoDashboard).length === 0 ? (
                  <tr><td colSpan="4" style={{...tableCellStyle, textAlign: 'center', color: '#666', padding: '30px'}}>No hay citas agendadas hoy que coincidan con la búsqueda.</td></tr>
                ) : (
                  (citasCalendario || []).filter(c => filtroBarberoDashboard === '' || c.trabajador === filtroBarberoDashboard).map((cita, i) => (
                    <tr key={i} className="agenda-row" data-barbero={cita.trabajador} style={{ background: i % 2 === 0 ? '#161616' : 'transparent' }}>
                      <td style={{...tableCellStyle, fontWeight: 'bold', color: 'var(--gold-jewel)'}}>{(cita.hora || '').slice(0,5)}</td>
                      <td style={{...tableCellStyle}}>{cita.cliente || 'Cliente'}</td>
                      <td style={{...tableCellStyle, color: '#aaa'}}>{cita.trabajador || '-'}</td>
                      <td style={tableCellStyle}>
                        <span style={{ 
                          background: cita.estado === 'Completada' ? 'rgba(39, 174, 96, 0.1)' : (cita.estado === 'Cancelada' ? 'rgba(231, 76, 60, 0.1)' : 'rgba(212, 175, 55, 0.1)'),
                          color: cita.estado === 'Completada' ? 'var(--green-emerald-light)' : (cita.estado === 'Cancelada' ? '#e74c3c' : 'var(--gold-jewel)'),
                          padding: '5px 10px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: 'bold'
                        }}>
                          {cita.estado}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        
        {/* CRM */}
        <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', padding: '20px' }}>
          <h3 style={{ margin: '0 0 20px 0', color: '#fff' }}>Alerta VIP (CRM)</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
            {(!crmClientes || !Array.isArray(crmClientes) || crmClientes.length === 0) ? (
              <p style={{ color: '#888', fontSize: '0.85rem' }}>No hay clientes registrados en CRM.</p>
            ) : (
              crmClientes.slice(0,6).map((c, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#111', padding: '15px', borderRadius: '8px', borderLeft: c.riesgo ? '3px solid #e74c3c' : '3px solid transparent' }}>
                  <div>
                    <div style={{ fontWeight: 'bold' }}>{c.nombre || 'Cliente'}</div>
                    <div style={{ fontSize: '0.8rem', color: c.riesgo ? '#e74c3c' : '#888', marginTop: '4px' }}>
                      {c.cortes_mes > 0 ? `${c.cortes_mes} cortes este mes` : (c.fecha_registro ? `Reg: ${(c.fecha_registro || '').slice(0,10)}` : 'Cliente')}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '0.9rem' }}>
                      {c.cortes_acumulados || c.cortes || 0} cortes
                    </div>
                    {c.telefono ? (
                      <a 
                        href={`https://wa.me/${c.telefono.replace(/[^0-9]/g, '')}`} 
                        target="_blank" 
                        rel="noreferrer" 
                        style={{ color: 'var(--green-emerald-light)', fontSize: '0.8rem', textDecoration: 'none', display: 'inline-block', marginTop: '4px' }}
                      >
                        Contactar ↗
                      </a>
                    ) : (
                      <span style={{ color: '#666', fontSize: '0.75rem', display: 'inline-block', marginTop: '4px' }}>Sin teléfono</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderBodega = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, color: 'var(--gold-jewel)' }}>Gestión de Inventario</h2>
        <button className="btn-primary" onClick={() => setEditingProd({ categoria_id: categorias[0]?.id, nombre: '', descripcion: '', precio: '', stock: 0, imagen_url: '' })}>+ Nuevo Producto</button>
      </div>

      {editingProd && (() => {
        const currentImages = editingProd.imagen_url ? editingProd.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
        return (
          <div style={{ background: 'rgba(26, 26, 26, 0.85)', backdropFilter: 'blur(12px)', padding: '25px', borderRadius: '14px', border: '2px solid var(--gold-jewel)', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '1px solid rgba(212, 175, 55, 0.2)', paddingBottom: '10px' }}>
              <h3 style={{ margin: 0, color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>{editingProd.id ? '✏️ Editar Producto' : '✨ Nuevo Producto'}</span>
              </h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {editingProd.id ? `ID: #${editingProd.id}` : 'Creando nuevo artículo'}
              </span>
            </div>

            <form onSubmit={guardarProducto} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '15px' }}>
              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Nombre del Producto *</label>
                <input className="input-field" placeholder="Ej: Pomada Mate Extra Fuerte" value={editingProd.nombre} onChange={e=>setEditingProd({...editingProd, nombre: e.target.value})} required style={{ margin: 0 }} />
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Categoría *</label>
                <select className="input-field" value={editingProd.categoria_id} onChange={e=>setEditingProd({...editingProd, categoria_id: e.target.value})} required style={{ margin: 0 }}>
                  {categorias.map(c => <option key={c.id} value={c.id} style={{ color: '#000' }}>{c.nombre}</option>)}
                </select>
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Precio ($ CLP) *</label>
                <input type="number" className="input-field" placeholder="Ej: 12000" value={editingProd.precio} onChange={e=>setEditingProd({...editingProd, precio: e.target.value})} required style={{ margin: 0 }} />
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Stock Disponible *</label>
                <input type="number" className="input-field" placeholder="Ej: 15" value={editingProd.stock} onChange={e=>setEditingProd({...editingProd, stock: e.target.value})} required style={{ margin: 0 }} />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Descripción del Producto (detalles, aroma, fijación, especificaciones)</label>
                <textarea 
                  className="input-field" 
                  rows="2" 
                  placeholder="Ej: Gorra trucker ajustable con bordado exclusivo de alta calidad. Talla única para adultos." 
                  value={editingProd.descripcion || ''} 
                  onChange={e=>setEditingProd({...editingProd, descripcion: e.target.value})} 
                  style={{ margin: 0, resize: 'vertical' }} 
                />
              </div>

              {/* GESTIÓN DE FOTOS (3 SLOTS PRINCIPALES + PORTADA A ELECCIÓN + EDICIÓN INDIVIDUAL) */}
              <div style={{ 
                gridColumn: '1 / -1', 
                background: 'rgba(0, 0, 0, 0.45)', 
                padding: '20px', 
                borderRadius: '14px', 
                border: '2px solid rgba(212, 175, 55, 0.4)',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <span style={{ fontWeight: 'bold', color: 'var(--gold-jewel)', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      📸 Galería de Fotos (3 Imágenes con Portada a Elección)
                    </span>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'block', marginTop: '3px' }}>
                      ⭐ <strong>La Foto 1 es la Portada</strong> que se ve en la tienda. Puedes pulsar <strong>"⭐ Elegir como Portada"</strong> en cualquier foto o usar <strong>"✏️ Cambiar Foto"</strong> para editar cualquiera de las 3 imágenes individualmente.
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ 
                      fontSize: '0.8rem', 
                      padding: '5px 12px', 
                      borderRadius: '20px', 
                      fontWeight: 'bold',
                      background: currentImages.length >= 3 ? 'rgba(39, 174, 96, 0.25)' : 'rgba(212, 175, 55, 0.18)',
                      color: currentImages.length >= 3 ? '#2ecc71' : 'var(--gold-jewel)',
                      border: `1px solid ${currentImages.length >= 3 ? '#27ae60' : 'var(--gold-jewel)'}`
                    }}>
                      {currentImages.length} de 3 fotos mínimas {currentImages.length >= 3 ? '✅ (Listo)' : '(Faltan fotos)'}
                    </span>
                  </div>
                </div>

                {/* 3 SLOTS DE FOTOS (FOTO 1 / PORTADA, FOTO 2, FOTO 3, Y FOTOS ADICIONALES SI HUBIESE) */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '16px' }}>
                  {[0, 1, 2, ...(currentImages.length > 3 ? Array.from({ length: currentImages.length - 3 }, (_, k) => k + 3) : [])].map((slotIdx) => {
                    const hasImage = slotIdx < currentImages.length;
                    const imgUrl = hasImage ? currentImages[slotIdx] : null;
                    const isPortada = slotIdx === 0;

                    const slotTitle = isPortada 
                      ? '⭐ Foto 1: PORTADA PRINCIPAL' 
                      : (slotIdx === 1 ? '🖼️ Foto 2: Secundaria' : (slotIdx === 2 ? '🔍 Foto 3: Detalle / Ángulo' : `📷 Foto ${slotIdx + 1}: Adicional`));

                    if (hasImage) {
                      return (
                        <div 
                          key={slotIdx}
                          style={{
                            background: isPortada ? 'rgba(212, 175, 55, 0.08)' : '#161616',
                            border: isPortada ? '2px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.15)',
                            borderRadius: '12px',
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: isPortada ? '0 0 16px rgba(212,175,55,0.35)' : '0 4px 10px rgba(0,0,0,0.4)',
                            transition: 'all 0.2s'
                          }}
                        >
                          {/* Cabecera del Slot */}
                          <div style={{
                            background: isPortada ? 'linear-gradient(90deg, #D4AF37, #F3E5AB)' : 'rgba(255,255,255,0.06)',
                            color: isPortada ? '#000' : 'var(--gold-jewel)',
                            padding: '6px 10px',
                            fontSize: '0.78rem',
                            fontWeight: 'bold',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center'
                          }}>
                            <span>{slotTitle}</span>
                            {isPortada && <span style={{ background: '#000', color: '#fff', fontSize: '0.65rem', padding: '1px 6px', borderRadius: '4px' }}>ACTIVA</span>}
                          </div>

                          {/* Imagen Preview */}
                          <div style={{ height: '160px', width: '100%', position: 'relative', backgroundColor: '#0c0c0c' }}>
                            <img 
                              src={resolveImageUrl(imgUrl)} 
                              alt={slotTitle} 
                              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                              onError={(e) => { e.target.src = '/icon-192.png'; }}
                            />
                          </div>

                          {/* Barra de Herramientas de Edición para este Slot */}
                          <div style={{ padding: '10px', background: '#121212', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              {/* Botón Cambiar / Editar Foto de este Slot */}
                              <label 
                                htmlFor={`replace-file-${slotIdx}`}
                                className="btn-outline-gold"
                                style={{
                                  flex: 1,
                                  padding: '6px 10px',
                                  fontSize: '0.78rem',
                                  textAlign: 'center',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '4px',
                                  margin: 0
                                }}
                                title={`Subir una nueva imagen para reemplazar ${slotTitle}`}
                              >
                                <span>✏️ Cambiar Foto</span>
                              </label>
                              <input 
                                id={`replace-file-${slotIdx}`} 
                                type="file" 
                                accept="image/*" 
                                onChange={(e) => {
                                  if (e.target.files && e.target.files[0]) {
                                    handleSlotImageUpload(slotIdx, e.target.files[0]);
                                  }
                                  e.target.value = '';
                                }} 
                                style={{ display: 'none' }} 
                              />

                              {/* Botón Eliminar Foto */}
                              <button 
                                type="button" 
                                onClick={() => handleRemoveProductImage(slotIdx)} 
                                style={{
                                  background: 'rgba(231,76,60,0.15)',
                                  border: '1px solid rgba(231,76,60,0.4)',
                                  color: '#e74c3c',
                                  borderRadius: '8px',
                                  padding: '6px 10px',
                                  fontSize: '0.8rem',
                                  cursor: 'pointer',
                                  fontWeight: 'bold'
                                }}
                                title="Eliminar esta foto"
                              >
                                🗑️
                              </button>
                            </div>

                            {/* Botón Poner como Portada y Reordenamiento */}
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              {!isPortada ? (
                                <button 
                                  type="button" 
                                  onClick={() => handleSetMainProductImage(slotIdx)}
                                  style={{
                                    flex: 1,
                                    background: 'linear-gradient(135deg, rgba(212, 175, 55, 0.25), rgba(212, 175, 55, 0.1))',
                                    border: '1px solid var(--gold-jewel)',
                                    color: 'var(--gold-jewel)',
                                    borderRadius: '6px',
                                    padding: '5px 8px',
                                    fontSize: '0.75rem',
                                    fontWeight: 'bold',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '4px'
                                  }}
                                  title="Convertir esta imagen en la foto principal de portada"
                                >
                                  ⭐ Elegir como Portada
                                </button>
                              ) : (
                                <div style={{ flex: 1, fontSize: '0.72rem', color: '#2ecc71', fontWeight: 'bold', textAlign: 'center', padding: '4px' }}>
                                  ✅ Es la Portada Oficial
                                </div>
                              )}

                              {/* Flechas mover */}
                              {slotIdx > 0 && (
                                <button 
                                  type="button"
                                  onClick={() => handleMoveProductImage(slotIdx, slotIdx - 1)}
                                  style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', borderRadius: '4px', width: '28px', height: '28px', cursor: 'pointer', fontSize: '0.8rem' }}
                                  title="Mover hacia la izquierda"
                                >
                                  ◀
                                </button>
                              )}
                              {slotIdx < currentImages.length - 1 && (
                                <button 
                                  type="button"
                                  onClick={() => handleMoveProductImage(slotIdx, slotIdx + 1)}
                                  style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', borderRadius: '4px', width: '28px', height: '28px', cursor: 'pointer', fontSize: '0.8rem' }}
                                  title="Mover hacia la derecha"
                                >
                                  ▶
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    } else {
                      // SLOT VACÍO
                      return (
                        <label 
                          key={slotIdx}
                          htmlFor={`upload-slot-${slotIdx}`}
                          style={{
                            border: isPortada ? '2px dashed var(--gold-jewel)' : '2px dashed rgba(212, 175, 55, 0.4)',
                            background: isPortada ? 'rgba(212, 175, 55, 0.04)' : 'rgba(255, 255, 255, 0.02)',
                            borderRadius: '12px',
                            minHeight: '230px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: subiendoImagenProd ? 'not-allowed' : 'pointer',
                            padding: '16px',
                            textAlign: 'center',
                            transition: 'all 0.2s ease'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--gold-jewel)'; e.currentTarget.style.backgroundColor = 'rgba(212, 175, 55, 0.08)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.borderColor = isPortada ? 'var(--gold-jewel)' : 'rgba(212, 175, 55, 0.4)'; e.currentTarget.style.backgroundColor = isPortada ? 'rgba(212, 175, 55, 0.04)' : 'rgba(255, 255, 255, 0.02)'; }}
                        >
                          <span style={{ fontSize: '2.4rem', marginBottom: '8px' }}>
                            {isPortada ? '⭐' : (slotIdx === 1 ? '🖼️' : '🔍')}
                          </span>
                          <span style={{ fontWeight: 'bold', color: isPortada ? 'var(--gold-jewel)' : '#fff', fontSize: '0.9rem', marginBottom: '4px' }}>
                            + Subir {isPortada ? 'Foto de Portada' : (slotIdx === 1 ? 'Foto 2' : 'Foto 3')}
                          </span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                            {isPortada ? '(Portada principal visible en catálogo)' : 'Haz clic para subir esta foto'}
                          </span>
                          <input 
                            id={`upload-slot-${slotIdx}`} 
                            type="file" 
                            accept="image/*" 
                            disabled={subiendoImagenProd}
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                handleSlotImageUpload(slotIdx, e.target.files[0]);
                              }
                              e.target.value = '';
                            }} 
                            style={{ display: 'none' }} 
                          />
                        </label>
                      );
                    }
                  })}
                </div>

                {/* Opciones adicionales: Subir en lote */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <label 
                      htmlFor="input-upload-prod-images-batch" 
                      className="btn-outline-gold" 
                      style={{ 
                        cursor: subiendoImagenProd ? 'not-allowed' : 'pointer', 
                        display: 'inline-flex', 
                        alignItems: 'center', 
                        gap: '6px', 
                        padding: '8px 14px', 
                        fontSize: '0.85rem',
                        margin: 0,
                        opacity: subiendoImagenProd ? 0.6 : 1
                      }}
                    >
                      <span>📁 + Subir Múltiples Fotos a la Vez</span>
                    </label>
                    <input 
                      id="input-upload-prod-images-batch" 
                      type="file" 
                      multiple 
                      accept="image/*" 
                      onChange={handleImageUpload} 
                      disabled={subiendoImagenProd}
                      style={{ display: 'none' }} 
                    />
                  </div>

                  {subiendoImagenProd && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--gold-jewel)', fontSize: '0.85rem' }}>
                      <span style={{ animation: 'spin 1s linear infinite', display: 'inline-block' }}>⏳</span>
                      <span>Subiendo imagen al servidor... Por favor espera.</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '15px', marginTop: '10px' }}>
                <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={subiendoImagenProd}>
                  {subiendoImagenProd ? 'Subiendo fotos...' : '💾 Guardar Producto'}
                </button>
                <button type="button" className="btn-outline-gold" style={{ flex: 1 }} onClick={() => setEditingProd(null)}>
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={tableHeaderStyle}>Prod.</th>
              <th style={tableHeaderStyle}>Nombre</th>
              <th style={tableHeaderStyle}>Categoría</th>
              <th style={tableHeaderStyle}>Precio</th>
              <th style={tableHeaderStyle}>Stock</th>
              <th style={tableHeaderStyle}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {productos.map((p, i) => {
              const pImages = p.imagen_url ? p.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
              return (
                <tr key={p.id} style={{ background: i % 2 === 0 ? '#161616' : 'transparent' }}>
                  <td style={{...tableCellStyle, width: '60px'}}>
                    <div 
                      onClick={() => pImages.length > 0 && setPreviewGaleriaAdmin({ images: pImages, index: 0, title: p.nombre })}
                      style={{ 
                        width: '45px', 
                        height: '45px', 
                        borderRadius: '6px', 
                        background: '#222', 
                        overflow: 'hidden', 
                        display: 'flex', 
                        justifyContent: 'center', 
                        alignItems: 'center', 
                        position: 'relative',
                        cursor: pImages.length > 0 ? 'pointer' : 'default',
                        border: pImages.length > 0 ? '1px solid rgba(212,175,55,0.3)' : '1px solid rgba(255,255,255,0.1)'
                      }}
                      title={pImages.length > 0 ? 'Toca para ver fotos en grande' : ''}
                    >
                      {pImages.length > 0 ? (
                        <>
                          <img 
                            src={resolveImageUrl(pImages[0])} 
                            alt={p.nombre} 
                            style={{width: '100%', height: '100%', objectFit: 'cover'}} 
                            onError={(e) => { 
                              e.target.style.display = 'none'; 
                              if (e.target.nextSibling) e.target.nextSibling.style.display = 'block';
                            }} 
                          />
                          {pImages.length > 1 && (
                            <span style={{ 
                              position: 'absolute', 
                              bottom: '2px', 
                              right: '2px', 
                              background: 'var(--gold-jewel)', 
                              color: '#000', 
                              fontSize: '0.65rem', 
                              fontWeight: 'bold', 
                              padding: '1px 4px', 
                              borderRadius: '4px',
                              boxShadow: '0 2px 4px rgba(0,0,0,0.8)'
                            }}>
                              +{pImages.length}
                            </span>
                          )}
                        </>
                      ) : null}
                      <span style={{ display: pImages.length > 0 ? 'none' : 'block', fontSize: '1.2rem' }}>🛍️</span>
                    </div>
                  </td>
                  <td style={{...tableCellStyle, fontWeight: 'bold'}}>{p.nombre}</td>
                  <td style={{...tableCellStyle, color: '#aaa'}}>{p.categoria_nombre}</td>
                  <td style={{...tableCellStyle, color: 'var(--gold-jewel)'}}>${Number(p.precio).toLocaleString('es-CL')}</td>
                  <td style={{...tableCellStyle}}>
                    <span style={{ 
                      background: p.stock < 5 ? 'rgba(231, 76, 60, 0.1)' : 'rgba(39, 174, 96, 0.1)', 
                      color: p.stock < 5 ? '#e74c3c' : 'var(--green-emerald-light)',
                      padding: '5px 10px', borderRadius: '20px', fontWeight: 'bold'
                    }}>{p.stock}</span>
                  </td>
                  <td style={tableCellStyle}>
                    <button onClick={() => setEditingProd(p)} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', marginRight: '10px' }} title="Editar">✏️</button>
                    <button onClick={() => borrarProducto(p.id)} style={{ background: 'transparent', border: 'none', color: '#e74c3c', cursor: 'pointer' }} title="Eliminar">🗑️</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderEquipo = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, color: 'var(--gold-jewel)' }}>Equipo y Barberos</h2>
        <button className="btn-primary" onClick={() => setEditingTrabajador({ nombre: '', email: '', foto_perfil: '' })}>+ Nuevo Barbero</button>
      </div>

      {editingTrabajador && (
         <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '16px' : '25px', borderRadius: '12px', border: '1px solid var(--gold-jewel)' }}>
           <h3 style={{ marginTop: 0, color: '#fff' }}>{editingTrabajador.id ? 'Editar' : 'Registrar'} Barbero</h3>
           <form onSubmit={guardarTrabajador} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '15px' }}>
             <input className="input-field" placeholder="Nombre completo" value={editingTrabajador.nombre} onChange={e=>setEditingTrabajador({...editingTrabajador, nombre: e.target.value})} required style={{ margin: 0 }} />
             <input type="email" className="input-field" placeholder="Correo electrónico" value={editingTrabajador.email} onChange={e=>setEditingTrabajador({...editingTrabajador, email: e.target.value})} required style={{ margin: 0 }} />
             <input type="text" className="input-field" placeholder={editingTrabajador.id ? "Nueva contraseña (dejar vacío si no cambia)" : "Contraseña (Ej: 123456)"} value={editingTrabajador.password || ''} onChange={e=>setEditingTrabajador({...editingTrabajador, password: e.target.value})} required={!editingTrabajador.id} style={{ margin: 0 }} />
             {/* Selector de Frecuencia de Pago */}
             <div style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
               <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Frecuencia de Pago / Liquidación:</label>
               <select 
                 className="input-field" 
                 value={editingTrabajador.frecuencia_pago || 'quincenal'} 
                 onChange={e => setEditingTrabajador({ ...editingTrabajador, frecuencia_pago: e.target.value })}
                 style={{ margin: 0, height: '42px' }}
               >
                 <option value="quincenal">🌓 Quincenal (1 al 15 y 16 al fin)</option>
                 <option value="semanal">📅 Semanal (Lunes a Domingo)</option>
                 <option value="mensual">🗓️ Mensual (1 al fin de mes)</option>
               </select>
             </div>
             {/* Subida de Foto del Barbero */}
             <div style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
               <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Foto de Perfil / Presentación:</label>
               <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                 <input 
                   type="file" 
                   className="input-field" 
                   accept="image/*" 
                   onChange={handleBarberoPhotoUpload} 
                   style={{ flex: 1, padding: '6px', cursor: 'pointer' }} 
                 />
                 {subiendoFotoBarbero && <span style={{ color: 'var(--gold-jewel)', fontSize: '0.8rem' }}>⏳ Subiendo...</span>}
                 {editingTrabajador.foto_perfil && (
                   <img 
                     src={resolveImageUrl(editingTrabajador.foto_perfil, `https://i.pravatar.cc/100?u=${editingTrabajador.id || 1}`)} 
                     alt="preview" 
                     style={{ width: '40px', height: '40px', borderRadius: '50%', border: '2px solid var(--gold-jewel)', objectFit: 'cover' }} 
                     onError={(e) => { e.target.src = `https://i.pravatar.cc/100?u=${editingTrabajador.id || 1}`; }}
                   />
                 )}
               </div>
             </div>

             <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '15px', marginTop: '10px' }}>
               <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={subiendoFotoBarbero}>
                 {subiendoFotoBarbero ? 'Subiendo foto...' : 'Guardar'}
               </button>
               <button type="button" className="btn-outline-gold" style={{ flex: 1 }} onClick={() => setEditingTrabajador(null)}>Cancelar</button>
             </div>
           </form>
         </div>
      )}

      <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={tableHeaderStyle}>Barbero</th>
              <th style={tableHeaderStyle}>Contacto</th>
              <th style={tableHeaderStyle}>Cortes Hoy</th>
              <th style={tableHeaderStyle}>Cortes Totales</th>
              <th style={tableHeaderStyle}>Frecuencia Pago</th>
              <th style={tableHeaderStyle}>Estado</th>
              <th style={tableHeaderStyle}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {trabajadores.map((t, i) => (
              <tr key={t.id} style={{ background: i % 2 === 0 ? '#161616' : 'transparent', opacity: t.activo ? 1 : 0.6 }}>
                <td style={{...tableCellStyle, display: 'flex', alignItems: 'center', gap: '15px', borderBottom: 'none'}}>
                  <img 
                    src={resolveImageUrl(t.foto_perfil, `https://i.pravatar.cc/100?u=${t.id}`)} 
                    alt={t.nombre} 
                    style={{ width: '45px', height: '45px', borderRadius: '50%', border: '2px solid var(--gold-jewel)', objectFit: 'cover' }} 
                    onError={(e) => { e.target.src = `https://i.pravatar.cc/100?u=${t.id}`; }}
                  />
                  <span style={{ fontWeight: 'bold' }}>{t.nombre}</span>
                </td>
                <td style={{...tableCellStyle, color: '#aaa'}}>{t.email}</td>
                <td style={{...tableCellStyle}}>
                  <span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '1.2rem' }}>{t.cortes_hoy || 0}</span>
                </td>
                <td style={{...tableCellStyle}}>
                  <span style={{ color: 'var(--green-emerald-light)', fontWeight: 'bold', fontSize: '1.2rem' }}>{t.cortes_totales || 0}</span>
                </td>
                <td style={tableCellStyle}>
                  <span style={{ 
                    background: t.frecuencia_pago === 'semanal' ? 'rgba(52, 152, 219, 0.15)' : (t.frecuencia_pago === 'mensual' ? 'rgba(155, 89, 182, 0.15)' : 'rgba(212, 175, 55, 0.15)'),
                    color: t.frecuencia_pago === 'semanal' ? '#3498db' : (t.frecuencia_pago === 'mensual' ? '#bb86fc' : 'var(--gold-jewel)'),
                    border: '1px solid currentColor',
                    padding: '3px 8px',
                    borderRadius: '8px',
                    fontSize: '0.75rem',
                    fontWeight: 'bold'
                  }}>
                    {t.frecuencia_pago === 'semanal' ? '📅 Semanal' : (t.frecuencia_pago === 'mensual' ? '🗓️ Mensual' : '🌓 Quincenal')}
                  </span>
                </td>
                <td style={tableCellStyle}>
                  <span style={{ background: t.activo ? 'rgba(39, 174, 96, 0.1)' : 'rgba(231, 76, 60, 0.1)', color: t.activo ? 'var(--green-emerald-light)' : '#e74c3c', padding: '5px 10px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: 'bold' }}>
                    {t.activo ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                <td style={tableCellStyle}>
                  <button onClick={() => setEditingTrabajador(t)} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', marginRight: '10px' }}>✏️</button>
                  <button onClick={() => toggleTrabajador(t.id)} style={{ background: 'transparent', border: '1px solid ' + (t.activo ? '#e74c3c' : 'var(--green-emerald-light)'), color: t.activo ? '#e74c3c' : 'var(--green-emerald-light)', cursor: 'pointer', padding: '5px 10px', borderRadius: '5px' }}>
                    {t.activo ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderServicios = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, color: 'var(--gold-jewel)' }}>Gestión de Servicios</h2>
        <button className="btn-primary" onClick={() => setEditingServicio({ nombre: '', precio: '', es_corte: true, activo: true })}>+ Nuevo Servicio</button>
      </div>

      {editingServicio && (
         <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: isMobile ? '16px' : '25px', borderRadius: '12px', border: '1px solid var(--gold-jewel)' }}>
           <h3 style={{ marginTop: 0, color: '#fff' }}>{editingServicio.id ? 'Editar' : 'Registrar'} Servicio</h3>
           <form onSubmit={guardarServicio} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '15px' }}>
             <input className="input-field" placeholder="Nombre del servicio (Ej: Corte Clásico)" value={editingServicio.nombre} onChange={e=>setEditingServicio({...editingServicio, nombre: e.target.value})} required style={{ margin: 0 }} />
             <input type="number" className="input-field" placeholder="Precio ($)" value={editingServicio.precio} onChange={e=>setEditingServicio({...editingServicio, precio: e.target.value})} required style={{ margin: 0 }} />
             
             <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                <input type="checkbox" checked={editingServicio.es_corte} onChange={e=>setEditingServicio({...editingServicio, es_corte: e.target.checked})} />
                Es un servicio principal de Corte (Acumula para premios)
             </label>
             <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                <input type="checkbox" checked={editingServicio.activo} onChange={e=>setEditingServicio({...editingServicio, activo: e.target.checked})} />
                Servicio Activo (Visible para clientes)
             </label>

             <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '15px', marginTop: '10px' }}>
               <button type="submit" className="btn-primary" style={{ flex: 1 }}>Guardar</button>
               <button type="button" className="btn-outline-gold" style={{ flex: 1 }} onClick={() => setEditingServicio(null)}>Cancelar</button>
             </div>
           </form>
         </div>
      )}

      <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={tableHeaderStyle}>Servicio</th>
              <th style={tableHeaderStyle}>Precio</th>
              <th style={tableHeaderStyle}>Tipo</th>
              <th style={tableHeaderStyle}>Estado</th>
              <th style={tableHeaderStyle}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {servicios.map((s, i) => (
              <tr key={s.id} style={{ background: i % 2 === 0 ? '#161616' : 'transparent', opacity: s.activo ? 1 : 0.6 }}>
                <td style={{...tableCellStyle, fontWeight: 'bold'}}>{s.nombre}</td>
                <td style={{...tableCellStyle, color: 'var(--gold-jewel)'}}>${Number(s.precio).toLocaleString('es-CL')}</td>
                <td style={{...tableCellStyle}}>
                  <span style={{ background: s.es_corte ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.1)', color: s.es_corte ? 'var(--gold-jewel)' : '#ccc', padding: '5px 10px', borderRadius: '20px', fontSize: '0.8rem' }}>
                    {s.es_corte ? '💇‍♂️ Corte Principal' : 'Adicional'}
                  </span>
                </td>
                <td style={tableCellStyle}>
                  <span style={{ background: s.activo ? 'rgba(39, 174, 96, 0.1)' : 'rgba(231, 76, 60, 0.1)', color: s.activo ? 'var(--green-emerald-light)' : '#e74c3c', padding: '5px 10px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: 'bold' }}>
                    {s.activo ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                <td style={tableCellStyle}>
                  <button onClick={() => setEditingServicio({
                    id: s.id, nombre: s.nombre, precio: s.precio, 
                    es_corte: Boolean(s.es_corte), activo: Boolean(s.activo)
                  })} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', marginRight: '10px' }}>✏️</button>
                  <button onClick={() => borrarServicio(s.id)} style={{ background: 'transparent', border: 'none', color: '#e74c3c', cursor: 'pointer' }}>🗑️</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const exportarExcelLiquidacion = async () => {
    if (!liquidacionData || !liquidacionData.barberos || liquidacionData.barberos.length === 0) {
      return alert("No hay datos de liquidación para el período seleccionado. Primero selecciona un rango con citas completadas.");
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'La Romana Back-Office';

    // 1. HOJA DE RESUMEN GENERAL
    const wsResumen = workbook.addWorksheet('Resumen General');
    
    // Encabezado
    wsResumen.mergeCells('A1:J1');
    const titleCell = wsResumen.getCell('A1');
    titleCell.value = 'LA ROMANA BARBER SHOP - LIQUIDACIÓN Y COMISIONES';
    titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    wsResumen.getRow(1).height = 35;

    wsResumen.mergeCells('A2:J2');
    const periodCell = wsResumen.getCell('A2');
    periodCell.value = `Período: ${liquidacionData.rango.inicio} al ${liquidacionData.rango.fin}`;
    periodCell.font = { italic: true, size: 10, color: { argb: 'FFD4AF37' } };
    periodCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2A2A2A' } };
    periodCell.alignment = { horizontal: 'center', vertical: 'middle' };
    wsResumen.getRow(2).height = 22;

    // Columnas
    wsResumen.getRow(4).values = [
      'BARBERO',
      'ESTADO DE PAGO',
      'FECHA DE PAGO',
      'MÉTODO DE PAGO',
      'N° COMPROBANTE',
      'DÍAS TRABAJADOS',
      'TOTAL CORTES',
      'TOTAL BRUTO ($)',
      'DESCUENTOS ($)',
      'TOTAL NETO ($)',
      'COMISIÓN BARBERO ($)',
      'GANANCIA TIENDA ($)',
      'PROMEDIO BRUTO / DÍA',
      'TICKET PROMEDIO'
    ];
    wsResumen.getRow(4).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsResumen.getRow(4).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
    wsResumen.getRow(4).border = { bottom: { style: 'thick', color: { argb: 'FFD4AF37' } } };

    wsResumen.columns = [
      { key: 'barbero', width: 22 },
      { key: 'estado_pago', width: 16, style: { alignment: { horizontal: 'center' } } },
      { key: 'fecha_pago', width: 16, style: { alignment: { horizontal: 'center' } } },
      { key: 'metodo_pago', width: 16, style: { alignment: { horizontal: 'center' } } },
      { key: 'comprobante', width: 18 },
      { key: 'dias', width: 16, style: { numFmt: '#,##0', alignment: { horizontal: 'center' } } },
      { key: 'cortes', width: 15, style: { numFmt: '#,##0', alignment: { horizontal: 'center' } } },
      { key: 'bruto', width: 18, style: { numFmt: '"$"#,##0' } },
      { key: 'descuentos', width: 16, style: { numFmt: '"$"#,##0' } },
      { key: 'neto', width: 18, style: { numFmt: '"$"#,##0' } },
      { key: 'com_barbero', width: 22, style: { numFmt: '"$"#,##0' } },
      { key: 'com_tienda', width: 22, style: { numFmt: '"$"#,##0' } },
      { key: 'prom_dia', width: 22, style: { numFmt: '"$"#,##0' } },
      { key: 'ticket_prom', width: 18, style: { numFmt: '"$"#,##0' } }
    ];

    liquidacionData.barberos.forEach(b => {
      wsResumen.addRow({
        barbero: b.barbero_nombre,
        estado_pago: b.estado_pago || (b.pago_info ? 'Pagado' : 'Pendiente'),
        fecha_pago: b.pago_info?.fecha_pago || '-',
        metodo_pago: b.pago_info?.metodo_pago || '-',
        comprobante: b.pago_info?.numero_comprobante || '-',
        dias: b.dias_trabajados,
        cortes: b.total_cortes,
        bruto: b.total_bruto,
        descuentos: b.total_descuentos,
        neto: b.total_neto,
        com_barbero: b.total_comision_barbero,
        com_tienda: b.total_ganancia_tienda,
        prom_dia: b.promedio_diario_bruto,
        ticket_prom: b.ticket_promedio
      });
    });

    // Fila de Totales
    const tot = liquidacionData.totales_generales;
    const totalRow = wsResumen.addRow({
      barbero: 'TOTALES GENERALES',
      estado_pago: `${tot.barberos_pagados_count || 0} Pagados / ${tot.barberos_pendientes_count || 0} Pend.`,
      fecha_pago: '-',
      metodo_pago: '-',
      comprobante: '-',
      dias: tot.dias_trabajados_total,
      cortes: tot.total_cortes,
      bruto: tot.total_bruto,
      descuentos: tot.total_descuentos,
      neto: tot.total_neto,
      com_barbero: tot.total_comision_barberos,
      com_tienda: tot.total_ganancia_tienda,
      prom_dia: tot.promedio_diario_bruto_global,
      ticket_prom: tot.ticket_promedio_global
    });
    totalRow.font = { bold: true, color: { argb: 'FFD4AF37' } };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
    totalRow.border = { top: { style: 'thick', color: { argb: 'FFD4AF37' } } };

    // 2. HOJAS INDIVIDUALES POR BARBERO
    liquidacionData.barberos.forEach(b => {
      const sheetName = b.barbero_nombre.substring(0, 25).replace(/[\\/*?:[\]]/g, '');
      const wsB = workbook.addWorksheet(sheetName);

      // Título
      wsB.mergeCells('A1:H1');
      const bTitle = wsB.getCell('A1');
      bTitle.value = `LIQUIDACIÓN DETALLADA: ${b.barbero_nombre.toUpperCase()}`;
      bTitle.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      bTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
      bTitle.alignment = { horizontal: 'center', vertical: 'middle' };
      wsB.getRow(1).height = 30;

      // KPIs
      wsB.mergeCells('A2:H2');
      const bSub = wsB.getCell('A2');
      bSub.value = `Cortes: ${b.total_cortes} | Días: ${b.dias_trabajados} | Bruto: $${b.total_bruto.toLocaleString('es-CL')} | Pago Barbero: $${b.total_comision_barbero.toLocaleString('es-CL')} | Local: $${b.total_ganancia_tienda.toLocaleString('es-CL')} | Prom/Día: $${b.promedio_diario_bruto.toLocaleString('es-CL')}`;
      bSub.font = { bold: true, size: 9, color: { argb: 'FFD4AF37' } };
      bSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2A2A2A' } };
      bSub.alignment = { horizontal: 'center', vertical: 'middle' };
      wsB.getRow(2).height = 24;

      // Sección 1: Desglose Día por Día
      wsB.getCell('A4').value = '1. DESGLOSE DÍA POR DÍA (CON % DE COMISIÓN DIARIO APLICADO)';
      wsB.getCell('A4').font = { bold: true, color: { argb: 'FFD4AF37' } };

      wsB.getRow(5).values = [
        'FECHA',
        'DÍA',
        'CORTES DÍA',
        'TOTAL BRUTO ($)',
        '% BARBERO',
        'PAGO BARBERO ($)',
        '% TIENDA',
        'GANANCIA TIENDA ($)'
      ];
      wsB.getRow(5).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      wsB.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
      wsB.getRow(5).border = { bottom: { style: 'thin', color: { argb: 'FFD4AF37' } } };

      wsB.columns = [
        { key: 'fecha', width: 14 },
        { key: 'dia', width: 14 },
        { key: 'cortes', width: 14, style: { numFmt: '#,##0', alignment: { horizontal: 'center' } } },
        { key: 'bruto', width: 18, style: { numFmt: '"$"#,##0' } },
        { key: 'pct_b', width: 14, style: { alignment: { horizontal: 'center' } } },
        { key: 'com_b', width: 18, style: { numFmt: '"$"#,##0' } },
        { key: 'pct_t', width: 14, style: { alignment: { horizontal: 'center' } } },
        { key: 'com_t', width: 18, style: { numFmt: '"$"#,##0' } }
      ];

      (b.detalle_dias || []).forEach(d => {
        wsB.addRow({
          fecha: d.fecha,
          dia: d.dia_nombre,
          cortes: d.cortes_dia,
          bruto: d.total_bruto_dia,
          pct_b: `${d.porcentaje_barbero}%`,
          com_b: d.comision_barbero_dia,
          pct_t: `${d.porcentaje_tienda}%`,
          com_t: d.ganancia_tienda_dia
        });
      });

      // Sección 2: Desglose de Citas
      const startCitasRow = (b.detalle_dias || []).length + 8;
      wsB.getCell(`A${startCitasRow}`).value = '2. DETALLE INDIVIDUAL DE CITAS ATENDIDAS';
      wsB.getCell(`A${startCitasRow}`).font = { bold: true, color: { argb: 'FFD4AF37' } };

      const headerCitasRow = startCitasRow + 1;
      wsB.getRow(headerCitasRow).values = [
        'FECHA',
        'HORA',
        'CLIENTE',
        'RUT',
        'SERVICIOS REALIZADOS',
        'MÉTODO PAGO',
        'TOTAL COBRADO ($)',
        'COMISIÓN BARBERO ($)'
      ];
      wsB.getRow(headerCitasRow).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      wsB.getRow(headerCitasRow).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };

      (b.citas || []).forEach(c => {
        wsB.addRow([
          c.fecha,
          c.hora.substring(0, 5),
          c.cliente_nombre,
          c.cliente_rut || '-',
          c.servicios_nombres,
          c.metodo_pago || 'Efectivo',
          Number(c.subtotal),
          Number(c.comision_barbero)
        ]);
      });
    });

    const buffer = await workbook.xlsx.writeBuffer();
    saveAs(new Blob([buffer]), `Liquidacion_La_Romana_${liquidacionData.rango.inicio}_al_${liquidacionData.rango.fin}.xlsx`);
  };

  const renderAnalitica = () => {
    const rangoInicio = liquidacionData?.rango?.inicio || liqFechaInicio;
    const rangoFin = liquidacionData?.rango?.fin || liqFechaFin;
    const tot = liquidacionData?.totales_generales || {
      total_cortes: 0,
      total_bruto: 0,
      total_descuentos: 0,
      total_neto: 0,
      total_comision_barberos: 0,
      total_ganancia_tienda: 0,
      dias_trabajados_total: 0,
      total_comision_pagada: 0,
      total_comision_pendiente: 0,
      barberos_pagados_count: 0,
      barberos_pendientes_count: 0
    };
    const barberosList = Array.isArray(liquidacionData?.barberos) ? liquidacionData.barberos : [];

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '25px', animation: 'fadeIn 0.3s ease-in' }}>
        
        {/* Cabecera Principal */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
          <div>
            <h2 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.5rem', display: 'flex', alignItems: 'center', gap: '10px' }}>
              📊 Liquidación de Barberos & Business Intelligence
            </h2>
            <span style={{ fontSize: '0.85rem', color: '#aaa' }}>
              Cálculo de comisiones con porcentajes diarios específicos, promedios y desglose por período.
            </span>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button 
              className="btn-outline-gold" 
              onClick={() => abrirHistorialPagos('todos')}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 18px', fontWeight: 'bold' }}
            >
              📜 Historial de Pagos
            </button>
            <button 
              className="btn-primary" 
              onClick={exportarExcelLiquidacion}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 18px', fontWeight: 'bold' }}
            >
              📥 Exportar Liquidación (.xlsx)
            </button>
            <button 
              className="btn-outline-gold" 
              onClick={() => cargarLiquidaciones(liqFechaInicio, liqFechaFin, liqBarberoId)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 16px' }}
            >
              🔄 Actualizar
            </button>
          </div>
        </div>

        {/* Configuración de Frecuencia de Pago (Individual por Barbero) */}
        {(() => {
          const barberoSeleccionadoObj = (trabajadores || []).find(t => String(t.id) === String(liqBarberoId));
          const freqActiva = barberoSeleccionadoObj ? (barberoSeleccionadoObj.frecuencia_pago || 'quincenal') : null;

          return (
            <div style={{ 
              background: 'rgba(26, 26, 26, 0.7)', 
              backdropFilter: 'blur(10px)', 
              padding: '16px 20px', 
              borderRadius: '12px', 
              border: '1px solid rgba(212, 175, 55, 0.4)', 
              display: 'flex', 
              flexDirection: 'column', 
              gap: '12px' 
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '1.2rem' }}>⚙️</span>
                    <strong style={{ color: 'var(--gold-jewel)', fontSize: '1rem' }}>
                      {barberoSeleccionadoObj 
                        ? `Modalidad de Pago: ${barberoSeleccionadoObj.nombre}` 
                        : 'Modalidades de Pago por Barbero'}
                    </strong>
                    <span style={{ 
                      background: barberoSeleccionadoObj 
                        ? (freqActiva === 'mensual' ? 'rgba(155, 89, 182, 0.2)' : 'rgba(212, 175, 55, 0.2)') 
                        : 'rgba(212, 175, 55, 0.15)', 
                      color: barberoSeleccionadoObj 
                        ? (freqActiva === 'mensual' ? '#bb86fc' : 'var(--gold-jewel)') 
                        : 'var(--gold-jewel)', 
                      border: '1px solid currentColor',
                      padding: '2px 8px', 
                      borderRadius: '6px', 
                      fontSize: '0.75rem', 
                      fontWeight: 'bold' 
                    }}>
                      {barberoSeleccionadoObj 
                        ? (freqActiva === 'mensual' ? '🗓️ Cobra Mensual' : (freqActiva === 'semanal' ? '📅 Cobra Semanal' : '🌓 Cobra Quincenal')) 
                        : 'Cada barbero cobra distinto'}
                    </span>
                  </div>
                  <span style={{ fontSize: '0.82rem', color: '#aaa', display: 'block', marginTop: '3px' }}>
                    {barberoSeleccionadoObj 
                      ? `Estás viendo las liquidaciones de ${barberoSeleccionadoObj.nombre}. El período se sincroniza automáticamente con su ciclo.`
                      : 'En la barbería cada profesional tiene su modalidad (ej. Carlos y Pedro cobran quincenal, Luis mensual). Selecciona a un barbero para liquidarlo según su ciclo:'}
                  </span>
                </div>

                {/* Botones de selección de barbero arriba */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => handleCambioBarberoLiquidacion('todos')}
                    style={{
                      background: liqBarberoId === 'todos' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                      color: liqBarberoId === 'todos' ? '#000' : '#ccc',
                      border: '1px solid ' + (liqBarberoId === 'todos' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.1)'),
                      padding: '6px 12px',
                      borderRadius: '8px',
                      fontSize: '0.78rem',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    👥 Todo el Equipo
                  </button>
                  {(trabajadores || []).filter(t => t.activo).map(t => {
                    const isSel = String(liqBarberoId) === String(t.id);
                    const tag = t.frecuencia_pago === 'mensual' ? '🗓️ Mensual' : '🌓 Quincenal';
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleCambioBarberoLiquidacion(t.id)}
                        style={{
                          background: isSel ? 'linear-gradient(135deg, #d4af37 0%, #aa820a 100%)' : 'rgba(255,255,255,0.06)',
                          color: isSel ? '#000' : '#ccc',
                          border: isSel ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '0.78rem',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <span>{t.nombre}</span>
                        <span style={{ 
                          fontSize: '0.72rem', 
                          background: t.frecuencia_pago === 'mensual' ? 'rgba(155, 89, 182, 0.35)' : 'rgba(0,0,0,0.3)', 
                          color: t.frecuencia_pago === 'mensual' ? '#e0bbff' : '#fff',
                          padding: '1px 5px', 
                          borderRadius: '4px' 
                        }}>
                          {tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Contenido condicional: Si está seleccionado un barbero, mostramos sus botones para cambiar su frecuencia. Si está "Todo el equipo", mostramos el resumen individual */}
              {barberoSeleccionadoObj ? (
                <div style={{ 
                  background: 'rgba(0,0,0,0.35)', 
                  padding: '12px 16px', 
                  borderRadius: '8px', 
                  border: '1px solid rgba(212, 175, 55, 0.3)',
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  flexWrap: 'wrap', 
                  gap: '12px' 
                }}>
                  <div>
                    <span style={{ color: '#fff', fontSize: '0.88rem', fontWeight: 'bold' }}>
                      Cambiar modalidad asignada a <span style={{ color: 'var(--gold-jewel)' }}>{barberoSeleccionadoObj.nombre}</span>:
                    </span>
                    <span style={{ 
                      color: freqActiva === 'mensual' ? '#bb86fc' : 'var(--gold-jewel)', 
                      fontSize: '0.84rem', 
                      marginLeft: '8px', 
                      fontWeight: 'bold' 
                    }}>
                      {freqActiva === 'mensual' ? '🗓️ Mensual (1 al fin de mes)' : (freqActiva === 'semanal' ? '📅 Semanal (L-D)' : '🌓 Quincenal (1-15 / 16-Fin)')}
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {[
                      { id: 'quincenal', label: '🌓 Quincenal (1-15 / 16-Fin)' },
                      { id: 'semanal', label: '📅 Semanal (L-D)' },
                      { id: 'mensual', label: '🗓️ Mensual (1-Fin)' }
                    ].map(f => {
                      const isSelected = freqActiva === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          disabled={guardandoFrecuenciaPago}
                          onClick={() => guardarFrecuenciaPago(f.id, barberoSeleccionadoObj.id)}
                          style={{
                            background: isSelected ? 'linear-gradient(135deg, #d4af37 0%, #aa820a 100%)' : 'rgba(0,0,0,0.5)',
                            color: isSelected ? '#000' : '#ccc',
                            border: isSelected ? '1px solid var(--gold-jewel)' : '1px solid #444',
                            padding: '8px 16px',
                            borderRadius: '8px',
                            fontWeight: 'bold',
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                            boxShadow: isSelected ? '0 2px 10px rgba(212, 175, 55, 0.3)' : 'none',
                            transition: 'all 0.2s ease'
                          }}
                          title={`Guardar modalidad ${f.label} para ${barberoSeleccionadoObj.nombre}`}
                        >
                          {isSelected ? '✓ ' : ''}{f.label}
                        </button>
                      );
                    })}
                    {guardandoFrecuenciaPago && <span style={{ color: 'var(--gold-jewel)', fontSize: '0.8rem' }}>Guardando...</span>}
                  </div>
                </div>
              ) : (
                <div style={{ 
                  background: 'rgba(0,0,0,0.25)', 
                  padding: '12px 16px', 
                  borderRadius: '8px', 
                  border: '1px solid rgba(255,255,255,0.06)',
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  flexWrap: 'wrap', 
                  gap: '12px' 
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '1.1rem' }}>💡</span>
                    <span style={{ color: '#bbb', fontSize: '0.84rem' }}>
                      <strong>Resumen de modalidades activas:</strong> Haz clic en un barbero para enfocar sus cortes y su ciclo exacto.
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {(trabajadores || []).filter(t => t.activo).map(t => {
                      const esMensual = t.frecuencia_pago === 'mensual';
                      return (
                        <div 
                          key={t.id}
                          onClick={() => handleCambioBarberoLiquidacion(t.id)}
                          style={{
                            background: esMensual ? 'rgba(155, 89, 182, 0.15)' : 'rgba(212, 175, 55, 0.12)',
                            border: esMensual ? '1px solid rgba(155, 89, 182, 0.4)' : '1px solid rgba(212, 175, 55, 0.3)',
                            padding: '4px 10px',
                            borderRadius: '6px',
                            fontSize: '0.78rem',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                          title={`Ver liquidación de ${t.nombre} (${esMensual ? 'Mensual' : 'Quincenal'})`}
                        >
                          <strong style={{ color: '#fff' }}>{t.nombre}:</strong>
                          <span style={{ 
                            color: esMensual ? '#bb86fc' : 'var(--gold-jewel)', 
                            fontWeight: 'bold' 
                          }}>
                            {esMensual ? '🗓️ Mensual' : '🌓 Quincenal'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Configuración de Porcentaje de Ganancias y Modalidad por Barbero (PUNTO 6) */}
        <div style={{ 
          background: 'rgba(26, 26, 26, 0.7)', 
          backdropFilter: 'blur(10px)', 
          padding: '16px 20px', 
          borderRadius: '12px', 
          border: '1px solid rgba(212, 175, 55, 0.4)', 
          display: 'flex', 
          flexDirection: 'column', 
          gap: '14px' 
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <span style={{ fontSize: '1.25rem' }}>💈</span>
              <strong style={{ color: 'var(--gold-jewel)', fontSize: '1rem' }}>Porcentajes y Modalidades por Barbero</strong>
            </div>
            <span style={{ fontSize: '0.82rem', color: '#aaa' }}>
              Cada barbero cobra con su propio porcentaje de comisión y su propia frecuencia de pago (Quincenal o Mensual). Puedes modificar ambos valores directamente aquí:
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '12px' }}>
            {(trabajadores || []).filter(t => t.activo).map(t => {
              const currentVal = porcentajesBarberosEdit[t.id] !== undefined ? porcentajesBarberosEdit[t.id] : (t.porcentaje_comision || 60);
              const isSaving = guardandoPorcentajeId === t.id;
              const isFocused = String(liqBarberoId) === String(t.id);
              const esMensual = t.frecuencia_pago === 'mensual';

              return (
                <div 
                  key={t.id} 
                  style={{ 
                    background: isFocused ? 'rgba(212, 175, 55, 0.08)' : 'rgba(0,0,0,0.4)', 
                    border: isFocused ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.08)', 
                    borderRadius: '10px', 
                    padding: '12px', 
                    display: 'flex', 
                    flexDirection: 'column',
                    gap: '10px',
                    boxShadow: isFocused ? '0 0 10px rgba(212, 175, 55, 0.2)' : 'none',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                    <div 
                      onClick={() => handleCambioBarberoLiquidacion(t.id)} 
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}
                      title={`Ver liquidaciones de ${t.nombre} y cargar su frecuencia`}
                    >
                      <img 
                        src={resolveImageUrl(t.foto_perfil, `https://i.pravatar.cc/100?u=${t.id}`)} 
                        alt={t.nombre} 
                        style={{ width: '42px', height: '42px', borderRadius: '50%', objectFit: 'cover', border: isFocused ? '2px solid var(--gold-jewel)' : '1px solid #666' }} 
                      />
                      <div>
                        <strong style={{ display: 'block', fontSize: '0.9rem', color: isFocused ? 'var(--gold-jewel)' : '#fff' }}>
                          {t.nombre}
                        </strong>
                        <span style={{ fontSize: '0.74rem', color: esMensual ? '#bb86fc' : 'var(--gold-jewel)', fontWeight: 'bold' }}>
                          {esMensual ? '🗓️ Cobro Mensual' : '🌓 Cobro Quincenal'}
                        </span>
                      </div>
                    </div>

                    {/* Porcentaje de Comisión */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', background: 'rgba(255,255,255,0.06)', borderRadius: '6px', padding: '0 6px', border: '1px solid #444' }}>
                        <input 
                          type="number" 
                          min="0" 
                          max="100" 
                          value={currentVal} 
                          onChange={e => setPorcentajesBarberosEdit({ ...porcentajesBarberosEdit, [t.id]: e.target.value })}
                          style={{ width: '44px', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.9rem', fontWeight: 'bold', textAlign: 'center', padding: '4px 0', outline: 'none' }} 
                        />
                        <span style={{ fontSize: '0.8rem', color: '#aaa' }}>%</span>
                      </div>
                      <button 
                        type="button" 
                        className="btn-primary" 
                        disabled={isSaving}
                        onClick={() => guardarPorcentajeBarbero(t.id, currentVal)}
                        style={{ padding: '6px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '4px' }}
                        title="Guardar porcentaje individual para este barbero"
                      >
                        {isSaving ? '⏳' : '💾 Guardar'}
                      </button>
                    </div>
                  </div>

                  {/* Fila inferior: Botones de modalidad Quincenal / Mensual directos por barbero */}
                  <div style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'space-between', 
                    paddingTop: '8px', 
                    borderTop: '1px solid rgba(255,255,255,0.06)',
                    fontSize: '0.78rem' 
                  }}>
                    <span style={{ color: '#888', fontSize: '0.75rem' }}>Modalidad de pago:</span>
                    <div style={{ display: 'flex', gap: '5px' }}>
                      <button
                        type="button"
                        disabled={guardandoFrecuenciaPago}
                        onClick={() => guardarFrecuenciaPago('quincenal', t.id)}
                        style={{
                          background: t.frecuencia_pago === 'quincenal' ? 'linear-gradient(135deg, #d4af37 0%, #aa820a 100%)' : 'rgba(255,255,255,0.06)',
                          color: t.frecuencia_pago === 'quincenal' ? '#000' : '#aaa',
                          border: t.frecuencia_pago === 'quincenal' ? '1px solid var(--gold-jewel)' : '1px solid #444',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                        title={`Asignar Quincenal a ${t.nombre}`}
                      >
                        {t.frecuencia_pago === 'quincenal' ? '✓ ' : ''}🌓 Quincenal
                      </button>

                      <button
                        type="button"
                        disabled={guardandoFrecuenciaPago}
                        onClick={() => guardarFrecuenciaPago('mensual', t.id)}
                        style={{
                          background: t.frecuencia_pago === 'mensual' ? '#9b59b6' : 'rgba(255,255,255,0.06)',
                          color: t.frecuencia_pago === 'mensual' ? '#fff' : '#aaa',
                          border: t.frecuencia_pago === 'mensual' ? '1px solid #9b59b6' : '1px solid #444',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                        title={`Asignar Mensual a ${t.nombre}`}
                      >
                        {t.frecuencia_pago === 'mensual' ? '✓ ' : ''}🗓️ Mensual
                      </button>

                      <button
                        type="button"
                        onClick={() => handleCambioBarberoLiquidacion(t.id)}
                        style={{
                          background: 'rgba(255,255,255,0.05)',
                          color: 'var(--gold-jewel)',
                          border: '1px solid rgba(212, 175, 55, 0.3)',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          cursor: 'pointer'
                        }}
                        title={`Ver liquidación de ${t.nombre}`}
                      >
                        🔍 Ver
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Panel de Filtro de Período */}
        <div style={{ background: 'rgba(26, 26, 26, 0.7)', backdropFilter: 'blur(10px)', padding: '20px', borderRadius: '12px', border: '1px solid var(--gold-jewel)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px' }}>
            <span style={{ fontWeight: 'bold', color: 'var(--gold-jewel)', fontSize: '0.95rem' }}>
              🗓️ Seleccionar Período de Liquidación:
            </span>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {[
                { id: 'esta_semana', label: '📅 Esta Semana' },
                { id: 'semana_anterior', label: '📅 Semana Ant.' },
                { id: 'esta_quincena', label: '🌓 Esta Quincena' },
                { id: 'quincena_anterior', label: '🌓 Quincena Ant.' },
                { id: 'este_mes', label: '🗓️ Este Mes' },
                { id: 'mes_anterior', label: '🗓️ Mes Ant.' },
                { id: 'ultimos_30', label: '⏱️ Últimos 30 Días' },
                { id: 'custom', label: '⚙️ Personalizado' }
              ].map(p => (
                <button
                  key={p.id}
                  onClick={() => aplicarPeriodoLiquidacion(p.id)}
                  style={{
                    background: liqPeriodo === p.id ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                    color: liqPeriodo === p.id ? '#000' : '#ccc',
                    border: '1px solid ' + (liqPeriodo === p.id ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.1)'),
                    borderRadius: '8px',
                    padding: '6px 12px',
                    fontSize: '0.8rem',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '15px', alignItems: 'end' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Fecha Desde:</label>
              <input 
                type="date" 
                min="2024-01-01"
                max="2035-12-31"
                className="input-field" 
                value={liqFechaInicio} 
                onChange={e => { 
                  const newIni = e.target.value;
                  setLiqFechaInicio(newIni); 
                  setLiqPeriodo('custom'); 
                  if (isFechaValida(newIni) && isFechaValida(liqFechaFin)) {
                    cargarLiquidaciones(newIni, liqFechaFin, liqBarberoId);
                  }
                }} 
                onBlur={e => {
                  const val = e.target.value;
                  if (!isFechaValida(val)) {
                    const baseYmd = isFechaValida(hoyStr) ? hoyStr : formatDateYMD(new Date());
                    const [by, bm] = baseYmd.split('-').map(Number);
                    const fallbackIni = isFechaValida(liqFiltrosRef.current?.inicio) ? liqFiltrosRef.current.inicio : `${by}-${String(bm).padStart(2, '0')}-01`;
                    setLiqFechaInicio(fallbackIni);
                    showToast('⚠️ Fecha Desde corregida automáticamente a un año válido.', 'error');
                  }
                }}
                style={{ margin: 0 }} 
              />
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Fecha Hasta:</label>
              <input 
                type="date" 
                min="2024-01-01"
                max="2035-12-31"
                className="input-field" 
                value={liqFechaFin} 
                onChange={e => { 
                  const newFin = e.target.value;
                  setLiqFechaFin(newFin); 
                  setLiqPeriodo('custom'); 
                  if (isFechaValida(liqFechaInicio) && isFechaValida(newFin)) {
                    cargarLiquidaciones(liqFechaInicio, newFin, liqBarberoId);
                  }
                }} 
                onBlur={e => {
                  const val = e.target.value;
                  if (!isFechaValida(val)) {
                    const fallbackFin = isFechaValida(liqFiltrosRef.current?.fin) ? liqFiltrosRef.current.fin : (isFechaValida(hoyStr) ? hoyStr : formatDateYMD(new Date()));
                    setLiqFechaFin(fallbackFin);
                    showToast('⚠️ Fecha Hasta corregida automáticamente a un año válido.', 'error');
                  }
                }}
                style={{ margin: 0 }} 
              />
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Filtrar Barbero:</label>
              <select 
                className="input-field" 
                value={liqBarberoId} 
                onChange={e => handleCambioBarberoLiquidacion(e.target.value)} 
                style={{ margin: 0 }}
              >
                <option value="todos">👥 Todos los Barberos</option>
                {(trabajadores || []).map(b => (
                  <option key={b.id} value={b.id}>
                    {b.nombre} ({b.frecuencia_pago === 'mensual' ? 'Mensual' : (b.frecuencia_pago === 'semanal' ? 'Semanal' : 'Quincenal')})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <button 
                type="button"
                className="btn-primary" 
                disabled={loadingLiquidacion}
                onClick={() => cargarLiquidaciones(liqFechaInicio, liqFechaFin, liqBarberoId)}
                style={{ width: '100%', padding: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
              >
                {loadingLiquidacion ? (
                  <>
                    <span className="spinner-border" style={{ display: 'inline-block', width: '14px', height: '14px', border: '2px solid rgba(0,0,0,0.3)', borderTopColor: '#000', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }}></span>
                    <span>Filtrando...</span>
                  </>
                ) : (
                  '🔍 Filtrar Resultados'
                )}
              </button>
            </div>
          </div>
        </div>


        {/* Tarjetas KPI de Resumen del Período */}
        <div style={{ 
          display: 'grid', 
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', 
          gap: '15px',
          opacity: loadingLiquidacion ? 0.65 : 1,
          transition: 'opacity 0.2s ease',
          pointerEvents: loadingLiquidacion ? 'none' : 'auto'
        }}>
          <div className="stat-card-badge">
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>💈 Cortes Realizados</span>
            <strong style={{ fontSize: '1.4rem', color: '#fff' }}>{tot.total_cortes || 0} citas</strong>
            <span style={{ fontSize: '0.72rem', color: 'var(--gold-jewel)' }}>{tot.dias_trabajados_total || 0} días con actividad</span>
          </div>

          <div className="stat-card-badge">
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>💰 Total Bruto Facturado</span>
            <strong style={{ fontSize: '1.4rem', color: 'var(--gold-jewel)' }}>
              ${Number(tot.total_bruto || 0).toLocaleString('es-CL')}
            </strong>
            <span style={{ fontSize: '0.72rem', color: '#aaa' }}>En servicios de barbería</span>
          </div>

          <div className="stat-card-badge" style={{ borderLeft: '4px solid #3498db' }}>
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>💵 Comisiones Devengadas</span>
            <strong style={{ fontSize: '1.4rem', color: '#3498db' }}>
              ${Number(tot.total_comision_barberos || 0).toLocaleString('es-CL')}
            </strong>
            <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Total a pagar barberos</span>
          </div>

          <div className="stat-card-badge" style={{ borderLeft: '4px solid #2ecc71' }}>
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>🟢 Comisiones Pagadas</span>
            <strong style={{ fontSize: '1.4rem', color: '#2ecc71' }}>
              ${Number(tot.total_comision_pagada || 0).toLocaleString('es-CL')}
            </strong>
            <span style={{ fontSize: '0.72rem', color: '#2ecc71' }}>
              {tot.barberos_pagados_count || 0} barberos liquidados
            </span>
          </div>

          <div className="stat-card-badge" style={{ borderLeft: '4px solid #f1c40f' }}>
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>🟡 Pendiente de Pago</span>
            <strong style={{ fontSize: '1.4rem', color: '#f1c40f' }}>
              ${Number(tot.total_comision_pendiente || 0).toLocaleString('es-CL')}
            </strong>
            <span style={{ fontSize: '0.72rem', color: '#f1c40f' }}>
              {tot.barberos_pendientes_count || 0} barberos por pagar
            </span>
          </div>

          <div className="stat-card-badge" style={{ borderLeft: '4px solid var(--gold-jewel)' }}>
            <span style={{ fontSize: '0.78rem', color: '#aaa' }}>🏬 Ganancia Local (Tienda)</span>
            <strong style={{ fontSize: '1.4rem', color: 'var(--gold-jewel)' }}>
              ${Number(tot.total_ganancia_tienda || 0).toLocaleString('es-CL')}
            </strong>
            <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Margen neto retenido</span>
          </div>
        </div>

        {/* Banner Informativo de Dinámica de Comisiones y Registro de Pagos */}
        <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid rgba(212, 175, 55, 0.25)', borderRadius: '10px', padding: '12px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '1.3rem' }}>💳</span>
            <span style={{ fontSize: '0.84rem', color: '#ddd' }}>
              <strong>Control y Registro de Pagos:</strong> Puedes marcar como pagada la liquidación de cada barbero con el botón <strong>"💰 Pagar Barbero"</strong>. Quedará guardado el monto, método y número de transferencia.
            </span>
          </div>
          <span style={{ fontSize: '0.78rem', color: 'var(--gold-jewel)', fontStyle: 'italic' }}>
            ✨ Consulta el historial completo haciendo clic en "📜 Historial de Pagos"
          </span>
        </div>

        {/* Tabla de Liquidación por Barbero */}
        <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto', boxShadow: '0 8px 25px rgba(0,0,0,0.5)' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid #333', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>📋 Liquidación Consolidada por Barbero ({rangoInicio} al {rangoFin})</span>
              {loadingLiquidacion && (
                <span style={{ fontSize: '0.78rem', color: 'var(--gold-jewel)', display: 'inline-flex', alignItems: 'center', gap: '5px', marginLeft: '10px' }}>
                  <span className="spinner-border" style={{ display: 'inline-block', width: '12px', height: '12px', border: '2px solid rgba(212,175,55,0.3)', borderTopColor: 'var(--gold-jewel)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }}></span>
                  Actualizando...
                </span>
              )}
            </h3>
            <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
              {barberosList.length} {barberosList.length === 1 ? 'barbero con actividad' : 'barberos con actividad'}
            </span>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ background: 'rgba(255,255,255,0.04)' }}>
                <th style={tableHeaderStyle}>Barbero</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Días Trab.</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Cortes</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'right' }}>Total Bruto</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'right', color: '#3498db' }}>Comisión ($)</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Estado de Pago</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'right', color: 'var(--gold-jewel)' }}>Ganancia Local ($)</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'right' }}>Prom. Diario</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loadingLiquidacion ? (
                <tr>
                  <td colSpan="9" style={{ ...tableCellStyle, textAlign: 'center', padding: '45px', color: 'var(--gold-jewel)', fontSize: '0.95rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '12px' }}>
                      <span className="spinner-border" style={{ display: 'inline-block', width: '30px', height: '30px', border: '3px solid rgba(212,175,55,0.3)', borderTopColor: 'var(--gold-jewel)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }}></span>
                      <strong style={{ color: 'var(--gold-jewel)' }}>Consultando y calculando liquidaciones en tiempo real...</strong>
                      <span style={{ fontSize: '0.78rem', color: '#aaa' }}>Filtrando datos de barbería para el período seleccionado</span>
                    </div>
                  </td>
                </tr>
              ) : (
                <>
                  {barberosList.map((b, i) => {
                    const estaPagado = b.estado_pago === 'Pagado' || !!b.pago_info;

                    return (
                      <tr 
                        key={b.barbero_id || i} 
                        style={{ background: i % 2 === 0 ? 'rgba(20, 20, 20, 0.7)' : 'transparent', borderBottom: '1px solid rgba(255,255,255,0.05)' }}
                      >
                        {/* Barbero */}
                        <td style={{ ...tableCellStyle, fontWeight: 'bold' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '1.2rem' }}>💈</span>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span>{b.barbero_nombre}</span>
                                <span style={{
                                  fontSize: '0.7rem',
                                  background: (b.frecuencia_pago === 'mensual' || (trabajadores.find(t=>String(t.id)===String(b.barbero_id))?.frecuencia_pago === 'mensual')) ? 'rgba(155, 89, 182, 0.2)' : 'rgba(212, 175, 55, 0.2)',
                                  color: (b.frecuencia_pago === 'mensual' || (trabajadores.find(t=>String(t.id)===String(b.barbero_id))?.frecuencia_pago === 'mensual')) ? '#bb86fc' : 'var(--gold-jewel)',
                                  border: '1px solid currentColor',
                                  borderRadius: '4px',
                                  padding: '1px 5px',
                                  fontWeight: 'bold'
                                }}>
                                  {(b.frecuencia_pago === 'mensual' || (trabajadores.find(t=>String(t.id)===String(b.barbero_id))?.frecuencia_pago === 'mensual')) ? '🗓️ Mensual' : '🌓 Quincenal'}
                                </span>
                              </div>
                              {estaPagado && b.pago_info?.numero_comprobante && (
                                <div style={{ fontSize: '0.72rem', color: '#aaa', fontWeight: 'normal' }}>
                                  Comprobante: {b.pago_info.numero_comprobante}
                                </div>
                              )}
                              {/* Aviso inteligente de ciclo si difiere del período visualizado */}
                              {(() => {
                                const freqB = b.frecuencia_pago || (trabajadores.find(t=>String(t.id)===String(b.barbero_id))?.frecuencia_pago) || 'quincenal';
                                if (freqB === 'mensual' && (liqPeriodo === 'esta_quincena' || liqPeriodo === 'quincena_anterior')) {
                                  return (
                                    <div style={{ marginTop: '3px' }}>
                                      <button
                                        type="button"
                                        onClick={() => handleCambioBarberoLiquidacion(b.barbero_id)}
                                        style={{
                                          background: 'rgba(155, 89, 182, 0.2)',
                                          border: '1px solid #9b59b6',
                                          color: '#bb86fc',
                                          padding: '2px 7px',
                                          borderRadius: '4px',
                                          fontSize: '0.68rem',
                                          fontWeight: 'bold',
                                          cursor: 'pointer',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px'
                                        }}
                                        title={`Cobra Mensual. Ver mes completo de ${b.barbero_nombre}`}
                                      >
                                        <span>🗓️ Cobra Mensual:</span>
                                        <span style={{ textDecoration: 'underline' }}>Ver Mes</span>
                                      </button>
                                    </div>
                                  );
                                }
                                if (freqB === 'quincenal' && (liqPeriodo === 'este_mes' || liqPeriodo === 'mes_anterior')) {
                                  return (
                                    <div style={{ marginTop: '3px' }}>
                                      <button
                                        type="button"
                                        onClick={() => handleCambioBarberoLiquidacion(b.barbero_id)}
                                        style={{
                                          background: 'rgba(212, 175, 55, 0.15)',
                                          border: '1px solid rgba(212, 175, 55, 0.5)',
                                          color: 'var(--gold-jewel)',
                                          padding: '2px 7px',
                                          borderRadius: '4px',
                                          fontSize: '0.68rem',
                                          fontWeight: 'bold',
                                          cursor: 'pointer',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px'
                                        }}
                                        title={`Cobra Quincenal. Ver quincena de ${b.barbero_nombre}`}
                                      >
                                        <span>🌓 Cobra Quincenal:</span>
                                        <span style={{ textDecoration: 'underline' }}>Ver Quincena</span>
                                      </button>
                                    </div>
                                  );
                                }
                                return null;
                              })()}
                            </div>
                          </div>
                        </td>

                        {/* Días y Cortes */}
                        <td style={{ ...tableCellStyle, textAlign: 'center' }}>{b.dias_trabajados || 0}</td>
                        <td style={{ ...tableCellStyle, textAlign: 'center', fontWeight: 'bold' }}>{b.total_cortes || 0}</td>

                        {/* Total Bruto */}
                        <td style={{ ...tableCellStyle, textAlign: 'right', fontWeight: 'bold' }}>
                          ${Number(b.total_bruto || 0).toLocaleString('es-CL')}
                        </td>

                        {/* Comisión Barbero */}
                        <td style={{ ...tableCellStyle, textAlign: 'right', color: '#3498db', fontWeight: 'bold', fontSize: '0.95rem' }}>
                          <div>${Number(b.total_comision_barbero || 0).toLocaleString('es-CL')}</div>
                          <span style={{ fontSize: '0.72rem', color: '#3498db', fontWeight: 'bold', background: 'rgba(52, 152, 219, 0.12)', padding: '1px 5px', borderRadius: '4px' }}>
                            {b.porcentaje_barbero || 60}% barbero
                          </span>
                        </td>

                        {/* Estado de Pago Badge */}
                        <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                          {estaPagado ? (
                            <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                              <span style={{
                                background: 'rgba(46, 204, 113, 0.15)',
                                color: '#2ecc71',
                                border: '1px solid #2ecc71',
                                padding: '3px 10px',
                                borderRadius: '12px',
                                fontWeight: 'bold',
                                fontSize: '0.78rem',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}>
                                ✅ Pagado
                              </span>
                              <span style={{ fontSize: '0.72rem', color: '#aaa' }}>
                                {b.pago_info?.fecha_pago} ({b.pago_info?.metodo_pago || 'Transferencia'})
                              </span>
                            </div>
                          ) : (
                            <span style={{
                              background: 'rgba(241, 196, 15, 0.15)',
                              color: '#f1c40f',
                              border: '1px solid #f1c40f',
                              padding: '3px 10px',
                              borderRadius: '12px',
                              fontWeight: 'bold',
                              fontSize: '0.78rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}>
                              🟡 Pendiente
                            </span>
                          )}
                        </td>

                        {/* Ganancia Tienda */}
                        <td style={{ ...tableCellStyle, textAlign: 'right', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>
                          <div>${Number(b.total_ganancia_tienda || 0).toLocaleString('es-CL')}</div>
                          <span style={{ fontSize: '0.72rem', color: 'var(--gold-jewel)', fontWeight: 'bold', background: 'rgba(212, 175, 55, 0.12)', padding: '1px 5px', borderRadius: '4px' }}>
                            {b.porcentaje_tienda || 40}% local
                          </span>
                        </td>

                        {/* Promedio Diario */}
                        <td style={{ ...tableCellStyle, textAlign: 'right', color: '#ccc' }}>
                          ${Number(b.promedio_diario_bruto || 0).toLocaleString('es-CL')}
                        </td>

                        {/* Acciones */}
                        <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', flexWrap: 'nowrap' }}>
                            {estaPagado ? (
                              <button 
                                className="btn-primary" 
                                onClick={() => abrirModalPago(b)}
                                style={{ padding: '4px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap', background: '#27ae60', borderColor: '#27ae60' }}
                                title="Ver detalles del comprobante o modificar registro de pago"
                              >
                                ✏️ Editar Pago
                              </button>
                            ) : (
                              <button 
                                className="btn-primary" 
                                onClick={() => abrirModalPago(b)}
                                style={{ padding: '4px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                title="Marcar como pagado y registrar transferencia o efectivo"
                              >
                                💰 Pagar Barbero
                              </button>
                            )}

                            <button 
                              type="button"
                              className="btn-outline-gold" 
                              onClick={() => {
                                printLiquidacionTicket({
                                  barberoNombre: b.barbero_nombre,
                                  periodoInicio: liquidacionData?.rango?.inicio || liqFechaInicio,
                                  periodoFin: liquidacionData?.rango?.fin || liqFechaFin,
                                  fechaPago: b.pago_info ? b.pago_info.fecha_pago : new Date().toISOString().split('T')[0],
                                  totalCortes: b.total_cortes || 0,
                                  diasTrabajados: b.dias_trabajados || (b.detalle_dias?.length || 0),
                                  totalBruto: Number(b.total_bruto || 0),
                                  comisionMonto: b.pago_info ? Number(b.pago_info.monto) : Number(b.total_comision_barbero || 0),
                                  gananciaTienda: Number(b.total_ganancia_tienda || 0),
                                  metodoPago: b.pago_info ? b.pago_info.metodo_pago : 'Transferencia',
                                  numeroComprobante: b.pago_info?.numero_comprobante || '',
                                  notas: b.pago_info?.notas || '',
                                  detalleDias: b.detalle_dias || []
                                });
                              }}
                              style={{ padding: '4px 8px', fontSize: '0.75rem', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                              title="Imprimir comprobante térmico de liquidación (POS-80)"
                            >
                              🖨️ Voucher
                            </button>
                            
                            <button 
                              className="btn-outline-gold" 
                              onClick={() => setBarberoDetalleModal(b)}
                              style={{ padding: '4px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                              title="Ver desglose de cortes y porcentajes día por día"
                            >
                              👁️ Desglose
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {barberosList.length === 0 && (
                    <tr>
                      <td colSpan="9" style={{ ...tableCellStyle, textAlign: 'center', padding: '35px', color: '#aaa' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '1.4rem' }}>📭</span>
                          <strong style={{ color: '#ccc' }}>No se encontraron citas completadas en el período seleccionado ({rangoInicio} al {rangoFin})</strong>
                          <span style={{ fontSize: '0.78rem', color: '#777' }}>Prueba seleccionando otro rango de fechas o eligiendo "Todos los Barberos" en el filtro.</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* Sección de Creador de Gráficos e Inteligencia de Negocios */}
        <div style={{ marginTop: '15px' }}>
          <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', padding: '25px', borderRadius: '12px', border: '1px solid #333', marginBottom: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
              <h3 style={{ margin: 0, color: 'var(--gold-jewel)' }}>📈 Creador de Gráficos BI Personalizados</h3>
              <button className="btn-outline-gold" onClick={exportarExcel} style={{ fontSize: '0.8rem', padding: '6px 14px' }}>
                📊 Exportar Gráficos Generados (.xlsx)
              </button>
            </div>

            <form onSubmit={generarGrafico} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '15px', alignItems: 'end' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Métrica</label>
                <select className="input-field" value={reportForm.metric} onChange={e=>setReportForm({...reportForm, metric: e.target.value})} style={{ margin: 0 }}>
                  <option value="ingresos_cortes">Ingresos por Cortes ($)</option>
                  <option value="ingresos_tienda">Ingresos por Tienda ($)</option>
                  <option value="citas_atendidas">Cantidad de Citas</option>
                  <option value="productos_vendidos">Cantidad de Productos</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Agrupar por</label>
                <select className="input-field" value={reportForm.groupBy} onChange={e=>setReportForm({...reportForm, groupBy: e.target.value})} style={{ margin: 0 }}>
                  <option value="fecha">Fecha</option>
                  <option value="barbero">Barbero</option>
                  <option value="servicio">Servicio / Tratamiento</option>
                  <option value="cliente">Cliente</option>
                  <option value="producto">Producto</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Tipo de Gráfico</label>
                <select className="input-field" value={reportForm.chartType} onChange={e=>setReportForm({...reportForm, chartType: e.target.value})} style={{ margin: 0 }}>
                  <option value="line">Líneas (Evolución)</option>
                  <option value="bar">Barras (Comparación)</option>
                  <option value="pie">Torta (Proporción)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Título del Gráfico</label>
                <input className="input-field" placeholder="Ej: Rendimiento de Barberos" value={reportForm.title} onChange={e=>setReportForm({...reportForm, title: e.target.value})} style={{ margin: 0 }} />
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Desde</label>
                  <input type="date" className="input-field" value={reportForm.startDate} onChange={e=>setReportForm({...reportForm, startDate: e.target.value})} style={{ margin: 0 }} />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontSize: '0.8rem', color: '#aaa' }}>Hasta</label>
                  <input type="date" className="input-field" value={reportForm.endDate} onChange={e=>setReportForm({...reportForm, endDate: e.target.value})} style={{ margin: 0 }} />
                </div>
              </div>

              <div>
                <button type="submit" className="btn-primary" style={{ width: '100%', padding: '10px' }}>
                  + Generar Gráfico
                </button>
              </div>
            </form>
          </div>

          {/* Grid de Gráficos */}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px' }}>
            {customCharts.map(chart => {
              const chartData = Array.isArray(chart?.data) ? chart.data : [];
              const chartConfig = chart?.config || { title: 'Gráfico', metric: '', chartType: 'bar', startDate: '', endDate: '' };

              return (
                <div key={chart.id} style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', padding: '20px', minHeight: '350px', position: 'relative' }}>
                  <button onClick={() => borrarGrafico(chart.id)} style={{ position: 'absolute', top: '15px', right: '15px', background: 'transparent', border: 'none', color: '#e74c3c', cursor: 'pointer', fontSize: '1.2rem' }}>✖</button>
                  <h3 style={{ margin: '0 0 5px 0', color: 'var(--gold-jewel)', fontSize: '1rem', paddingRight: '30px' }}>{chartConfig.title}</h3>
                  <p style={{ margin: '0 0 15px 0', fontSize: '0.75rem', color: '#888' }}>{chartConfig.startDate} a {chartConfig.endDate}</p>
                  
                  <div style={{ width: '100%', height: 260 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      {chartConfig.chartType === 'line' ? (
                        <LineChart data={chartData} margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                          <XAxis dataKey="label" stroke="#888" tick={{fontSize: 10}} />
                          <YAxis stroke="#888" tick={{fontSize: 10}} tickFormatter={v => (chartConfig.metric || '').includes('ingresos') ? `$${Number(v || 0).toLocaleString('es-CL')}` : v} />
                          <Tooltip contentStyle={{ backgroundColor: '#111', border: '1px solid var(--gold-jewel)' }} itemStyle={{ color: 'var(--gold-jewel)' }} formatter={v => (chartConfig.metric || '').includes('ingresos') ? [`$${Number(v || 0).toLocaleString('es-CL')}`, 'Monto'] : [v, 'Cantidad']} />
                          <Line type="monotone" dataKey="valor" stroke="var(--gold-jewel)" strokeWidth={3} />
                        </LineChart>
                      ) : chartConfig.chartType === 'bar' ? (
                        <BarChart data={chartData} margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                          <XAxis dataKey="label" stroke="#888" tick={{fontSize: 10}} />
                          <YAxis stroke="#888" tick={{fontSize: 10}} tickFormatter={v => (chartConfig.metric || '').includes('ingresos') ? `$${Number(v || 0).toLocaleString('es-CL')}` : v} />
                          <Tooltip contentStyle={{ backgroundColor: '#111', border: '1px solid var(--gold-jewel)' }} itemStyle={{ color: 'var(--gold-jewel)' }} cursor={{fill: '#222'}} formatter={v => (chartConfig.metric || '').includes('ingresos') ? [`$${Number(v || 0).toLocaleString('es-CL')}`, 'Monto'] : [v, 'Cantidad']} />
                          <Bar dataKey="valor" fill="var(--gold-jewel)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      ) : (
                        <PieChart margin={{ top: 10, right: 10, left: 10, bottom: 10 }}>
                          <Tooltip 
                            contentStyle={{ backgroundColor: '#111', border: '1px solid #D4AF37', borderRadius: '8px' }} 
                            itemStyle={{ color: '#D4AF37' }} 
                            formatter={(v, name, item) => (chartConfig.metric || '').includes('ingresos') ? [`$${Number(v || 0).toLocaleString('es-CL')}`, item?.payload?.label || name || 'Monto'] : [v, item?.payload?.label || name || 'Cantidad']} 
                          />
                          <Pie 
                            data={chartData} 
                            dataKey="valor" 
                            nameKey="label" 
                            cx="50%" 
                            cy="50%" 
                            innerRadius={40} 
                            outerRadius={75} 
                            paddingAngle={2}
                            label={({ label, percent }) => {
                              const pct = ((percent || 0) * 100).toFixed(0);
                              if (Number(pct) < 3) return '';
                              const cleanName = label ? (label.length > 12 ? label.substring(0, 10) + '...' : label) : '';
                              return `${cleanName} (${pct}%)`;
                            }}
                          >
                            {chartData.map((entry, index) => (
                              <Cell 
                                key={`cell-${index}`} 
                                fill={[
                                  '#D4AF37', '#E67E22', '#3498DB', '#2ECC71', 
                                  '#9B59B6', '#E74C3C', '#1ABC9C', '#F39C12', 
                                  '#34495E', '#16A085', '#E84393', '#00CEC9'
                                ][index % 12]} 
                              />
                            ))}
                          </Pie>
                        </PieChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    );
  };

  const renderPedidos = () => {
    const filterText = (pedidosSearch || '').trim().toLowerCase();

    // 1. Cálculos de fechas para filtros
    const now = new Date();
    const hoyStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    
    const ayerObj = new Date();
    ayerObj.setDate(now.getDate() - 1);
    const ayerStr = `${ayerObj.getFullYear()}-${String(ayerObj.getMonth() + 1).padStart(2, '0')}-${String(ayerObj.getDate()).padStart(2, '0')}`;
    
    const hace7diasObj = new Date();
    hace7diasObj.setDate(now.getDate() - 7);
    hace7diasObj.setHours(0, 0, 0, 0);

    const primerDiaMesObj = new Date(now.getFullYear(), now.getMonth(), 1);

    // 2. Filtrar
    const pedidosFiltrados = pedidosAdmin.filter(p => {
      // Filtro por Estado
      if (pedidosFiltroEstado !== 'todos' && p.estado !== pedidosFiltroEstado) {
        return false;
      }

      // Filtro por Período de Fecha
      const fechaP = new Date(p.fecha_creacion);
      const fechaPStr = p.fecha_creacion ? p.fecha_creacion.split(' ')[0].split('T')[0] : '';

      if (pedidosFiltroFecha === 'hoy' && fechaPStr !== hoyStr) {
        return false;
      }
      if (pedidosFiltroFecha === 'ayer' && fechaPStr !== ayerStr) {
        return false;
      }
      if (pedidosFiltroFecha === '7dias' && fechaP < hace7diasObj) {
        return false;
      }
      if (pedidosFiltroFecha === 'mes' && fechaP < primerDiaMesObj) {
        return false;
      }
      if (pedidosFiltroFecha === 'custom') {
        if (pedidosFechaDesde && fechaPStr < pedidosFechaDesde) return false;
        if (pedidosFechaHasta && fechaPStr > pedidosFechaHasta) return false;
      }

      // Filtro por Búsqueda Multi-campo (ID, Cliente, RUT, Teléfono, Email, Productos)
      if (filterText) {
        const idFormatted = `lr-${String(p.id).padStart(4, '0')}`.toLowerCase();
        const idRaw = String(p.id);
        const clienteNom = (p.cliente || '').toLowerCase();
        const clienteRut = (p.cliente_rut || '').toLowerCase();
        const clienteTel = (p.cliente_telefono || '').toLowerCase();
        const clienteMail = (p.cliente_email || '').toLowerCase();
        const dateFormatted = new Date(p.fecha_creacion).toLocaleDateString().toLowerCase();
        const prodsMatch = (p.detalles || []).some(d => (d.producto || '').toLowerCase().includes(filterText));

        const matchesSearch = 
          idFormatted.includes(filterText) ||
          idRaw.includes(filterText) ||
          clienteNom.includes(filterText) ||
          clienteRut.includes(filterText) ||
          clienteTel.includes(filterText) ||
          clienteMail.includes(filterText) ||
          dateFormatted.includes(filterText) ||
          prodsMatch;

        if (!matchesSearch) return false;
      }

      return true;
    });

    // 3. Ordenar
    const pedidosOrdenados = [...pedidosFiltrados].sort((a, b) => {
      if (pedidosSortOrder === 'fecha_desc') {
        return new Date(b.fecha_creacion) - new Date(a.fecha_creacion);
      }
      if (pedidosSortOrder === 'fecha_asc') {
        return new Date(a.fecha_creacion) - new Date(b.fecha_creacion);
      }
      if (pedidosSortOrder === 'monto_desc') {
        return Number(b.total) - Number(a.total);
      }
      if (pedidosSortOrder === 'monto_asc') {
        return Number(a.total) - Number(b.total);
      }
      if (pedidosSortOrder === 'id_desc') {
        return b.id - a.id;
      }
      return 0;
    });

    // 4. Estadísticas del filtro
    const totalRecaudado = pedidosOrdenados.reduce((sum, p) => sum + Number(p.total || 0), 0);
    const totalPendientes = pedidosOrdenados.filter(p => p.estado === 'Pendiente' || p.estado === 'Preparando').length;
    const totalEntregados = pedidosOrdenados.filter(p => p.estado === 'Entregado' || p.estado === 'Pagado').length;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s ease-in' }}>
        {/* Cabecera Principal */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px' }}>
          <div>
            <h2 style={{ margin: 0, color: 'var(--gold-jewel)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              🧾 Gestión y Control de Tickets / Pedidos
            </h2>
            <p style={{ margin: '4px 0 0 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              Visualiza, filtra, ordena y administra los tickets emitidos en la tienda y barbería.
            </p>
          </div>
          <button 
            onClick={cargarPedidosAdmin} 
            className="btn-outline-gold" 
            style={{ padding: '8px 16px', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            🔄 Actualizar Tickets
          </button>
        </div>

        {/* Tarjetas de Resumen KPI */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '15px' }}>
          <div className="stat-card-badge">
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>📋 Tickets Visibles</span>
            <strong style={{ fontSize: '1.4rem', color: '#fff' }}>{pedidosOrdenados.length} <span style={{ fontSize: '0.85rem', color: '#888', fontWeight: 'normal' }}>/ {pedidosAdmin.length}</span></strong>
          </div>
          <div className="stat-card-badge">
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>💰 Total Recaudado</span>
            <strong style={{ fontSize: '1.4rem', color: 'var(--gold-jewel)' }}>${totalRecaudado.toLocaleString('es-CL')}</strong>
          </div>
          <div className="stat-card-badge">
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>⏳ Pendientes / Preparando</span>
            <strong style={{ fontSize: '1.4rem', color: '#f1c40f' }}>{totalPendientes}</strong>
          </div>
          <div className="stat-card-badge">
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>✅ Entregados / Pagados</span>
            <strong style={{ fontSize: '1.4rem', color: 'var(--green-emerald-light)' }}>{totalEntregados}</strong>
          </div>
        </div>

        {/* Barra de Filtros, Búsqueda y Ordenamiento */}
        <div style={{ background: 'rgba(26, 26, 26, 0.7)', backdropFilter: 'blur(10px)', border: '1px solid #333', borderRadius: '12px', padding: '18px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', alignItems: 'end' }}>
            
            {/* Buscador Multi-campo */}
            <div style={{ position: 'relative' }}>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--gold-jewel)', marginBottom: '5px', fontWeight: 'bold' }}>
                🔍 Buscar Ticket / Cliente / WhatsApp / Ítems
              </label>
              <div style={{ position: 'relative' }}>
                <input 
                  type="text" 
                  placeholder="Ej: LR-0001, Juan, +569, Cera..." 
                  className="input-field" 
                  style={{ width: '100%', margin: 0, paddingRight: pedidosSearch ? '30px' : '10px' }}
                  value={pedidosSearch}
                  onChange={e => setPedidosSearch(e.target.value)}
                />
                {pedidosSearch && (
                  <button 
                    onClick={() => setPedidosSearch('')} 
                    style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#888', cursor: 'pointer', fontSize: '1.1rem' }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {/* Ordenamiento por Fecha / Monto */}
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--gold-jewel)', marginBottom: '5px', fontWeight: 'bold' }}>
                ⏱️ Ordenar Por
              </label>
              <select 
                className="input-field" 
                style={{ width: '100%', margin: 0 }}
                value={pedidosSortOrder}
                onChange={e => setPedidosSortOrder(e.target.value)}
              >
                <option value="fecha_desc">📅 Fecha: Más Recientes Primero</option>
                <option value="fecha_asc">📅 Fecha: Más Antiguos Primero</option>
                <option value="monto_desc">💰 Monto: Mayor a Menor</option>
                <option value="monto_asc">🏷️ Monto: Menor a Mayor</option>
                <option value="id_desc">🔢 N° Ticket: Mayor a Menor</option>
              </select>
            </div>

            {/* Filtro por Fecha / Período */}
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--gold-jewel)', marginBottom: '5px', fontWeight: 'bold' }}>
                🗓️ Período de Fecha
              </label>
              <select 
                className="input-field" 
                style={{ width: '100%', margin: 0 }}
                value={pedidosFiltroFecha}
                onChange={e => setPedidosFiltroFecha(e.target.value)}
              >
                <option value="todos">Todos los Tiempos</option>
                <option value="hoy">Hoy ({hoyStr})</option>
                <option value="ayer">Ayer</option>
                <option value="7dias">Últimos 7 Días</option>
                <option value="mes">Este Mes</option>
                <option value="custom">📅 Rango Personalizado...</option>
              </select>
            </div>

            {/* Filtro por Estado */}
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--gold-jewel)', marginBottom: '5px', fontWeight: 'bold' }}>
                🏷️ Estado del Ticket
              </label>
              <select 
                className="input-field" 
                style={{ width: '100%', margin: 0 }}
                value={pedidosFiltroEstado}
                onChange={e => setPedidosFiltroEstado(e.target.value)}
              >
                <option value="todos">Todos los Estados</option>
                <option value="Pendiente">🟡 Pendiente</option>
                <option value="Preparando">🔵 Preparando</option>
                <option value="Pagado">🟢 Pagado</option>
                <option value="Entregado">✨ Entregado</option>
                <option value="Cancelado">🔴 Cancelado</option>
              </select>
            </div>
          </div>

          {/* Rango de Fechas Personalizado */}
          {pedidosFiltroFecha === 'custom' && (
            <div style={{ display: 'flex', gap: '15px', alignItems: 'center', marginTop: '15px', paddingTop: '15px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: '#aaa', marginBottom: '4px' }}>Desde:</label>
                <input 
                  type="date" 
                  className="input-field" 
                  style={{ margin: 0 }}
                  value={pedidosFechaDesde}
                  onChange={e => setPedidosFechaDesde(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: '#aaa', marginBottom: '4px' }}>Hasta:</label>
                <input 
                  type="date" 
                  className="input-field" 
                  style={{ margin: 0 }}
                  value={pedidosFechaHasta}
                  onChange={e => setPedidosFechaHasta(e.target.value)}
                />
              </div>
            </div>
          )}

          {/* Botón para Limpiar Filtros si hay alguno activo */}
          {(pedidosSearch || pedidosFiltroEstado !== 'todos' || pedidosFiltroFecha !== 'todos' || pedidosSortOrder !== 'fecha_desc') && (
            <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end' }}>
              <button 
                onClick={() => {
                  setPedidosSearch('');
                  setPedidosFiltroEstado('todos');
                  setPedidosFiltroFecha('todos');
                  setPedidosSortOrder('fecha_desc');
                  setPedidosFechaDesde('');
                  setPedidosFechaHasta('');
                }}
                style={{ background: 'transparent', border: '1px dashed #666', color: '#aaa', padding: '4px 12px', borderRadius: '5px', fontSize: '0.78rem', cursor: 'pointer' }}
              >
                🧹 Restablecer todos los filtros
              </button>
            </div>
          )}
        </div>

        {/* Tabla de Tickets */}
        <div style={{ background: 'rgba(26, 26, 26, 0.6)', backdropFilter: 'blur(10px)', borderRadius: '12px', border: '1px solid #333', overflowX: 'auto', boxShadow: '0 8px 25px rgba(0,0,0,0.5)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={tableHeaderStyle}>N° Ticket / Fecha</th>
                <th style={tableHeaderStyle}>Cliente</th>
                <th style={tableHeaderStyle}>Detalles (Artículos / Boleta)</th>
                <th style={tableHeaderStyle}>Total ($)</th>
                <th style={tableHeaderStyle}>Estado</th>
                <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {pedidosOrdenados.map((p, i) => {
                const idFormatted = `LR-${String(p.id).padStart(4, '0')}`;
                const fechaObj = new Date(p.fecha_creacion);
                const fechaStr = fechaObj.toLocaleDateString('es-CL');
                const horaStr = fechaObj.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

                return (
                  <tr key={p.id} style={{ background: i % 2 === 0 ? 'rgba(20, 20, 20, 0.7)' : 'transparent', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    {/* Ticket & Fecha */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top' }}>
                      <div style={{ display: 'inline-block', background: 'rgba(212, 175, 55, 0.15)', border: '1px solid var(--gold-jewel)', padding: '2px 8px', borderRadius: '6px', color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '0.95rem', marginBottom: '4px' }}>
                        {idFormatted}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#fff', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        📅 {fechaStr}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#888' }}>
                        ⏰ {horaStr} hrs
                      </div>
                    </td>

                    {/* Cliente */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top' }}>
                      <strong style={{ fontSize: '0.95rem', color: '#fff' }}>👤 {p.cliente}</strong>
                      {p.cliente_telefono && (
                        <a 
                          href={`https://wa.me/${p.cliente_telefono.replace(/\D/g, '')}?text=${encodeURIComponent(`Hola ${p.cliente}, te escribimos de La Romana respecto a tu ticket ${idFormatted}.`)}`} 
                          target="_blank" 
                          rel="noreferrer" 
                          style={{ fontSize: '0.8rem', color: 'var(--green-emerald-light)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}
                        >
                          🟢 {p.cliente_telefono}
                        </a>
                      )}
                      {p.cliente_email && (
                        <div style={{ fontSize: '0.75rem', color: '#888', marginTop: '2px' }}>
                          ✉️ {p.cliente_email}
                        </div>
                      )}
                    </td>

                    {/* Detalles / Productos */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top', fontSize: '0.85rem' }}>
                      {(!p.detalles || p.detalles.length === 0) ? (
                        <span style={{ color: '#888', fontStyle: 'italic' }}>Sin desglose de ítems</span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          {p.detalles.map((det, idx) => {
                            const detImgs = resolveDetalleImages(det, productos);
                            const thumbUrl = detImgs.length > 0 ? resolveImageUrl(detImgs[0]) : '';
                            return (
                              <div
                                key={idx}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '10px',
                                  background: 'rgba(255,255,255,0.03)',
                                  border: '1px solid rgba(255,255,255,0.07)',
                                  padding: '6px 8px',
                                  borderRadius: '8px'
                                }}
                              >
                                <div
                                  onClick={() => detImgs.length > 0 && setPreviewGaleriaAdmin({ images: detImgs, index: 0, title: det.producto })}
                                  style={{
                                    width: '44px',
                                    height: '44px',
                                    borderRadius: '6px',
                                    overflow: 'hidden',
                                    background: '#161616',
                                    border: detImgs.length > 0 ? '1px solid rgba(212,175,55,0.45)' : '1px solid rgba(255,255,255,0.1)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                    cursor: detImgs.length > 0 ? 'zoom-in' : 'default',
                                    position: 'relative'
                                  }}
                                  title={detImgs.length > 0 ? 'Toca para ampliar foto del producto' : 'Sin foto'}
                                >
                                  {thumbUrl ? (
                                    <img
                                      src={thumbUrl}
                                      alt={det.producto}
                                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                      onError={e => {
                                        e.currentTarget.style.display = 'none';
                                        if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = 'flex';
                                      }}
                                    />
                                  ) : null}
                                  <span style={{ display: thumbUrl ? 'none' : 'flex', fontSize: '1.2rem' }}>🛍️</span>
                                </div>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ color: '#fff', fontWeight: '600', lineHeight: '1.25' }}>
                                    <strong style={{ color: 'var(--gold-jewel)' }}>{det.cantidad}x</strong> {det.producto}
                                  </div>
                                  <div style={{ fontSize: '0.76rem', color: 'var(--gold-jewel)', marginTop: '2px' }}>
                                    ${Number(det.precio_unitario).toLocaleString('es-CL')} c/u
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </td>

                    {/* Total */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top', color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '1.05rem' }}>
                      ${Number(p.total).toLocaleString('es-CL')}
                    </td>

                    {/* Estado */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top' }}>
                      <select 
                        value={p.estado}
                        onChange={(e) => cambiarEstadoPedido(p.id, e.target.value)}
                        style={{
                          background: p.estado === 'Pagado' || p.estado === 'Entregado' ? 'rgba(39, 174, 96, 0.2)' : 
                                      p.estado === 'Cancelado' ? 'rgba(231, 76, 60, 0.2)' : 
                                      p.estado === 'Preparando' ? 'rgba(41, 128, 185, 0.2)' : 
                                      'rgba(241, 196, 15, 0.2)',
                          color: p.estado === 'Pagado' || p.estado === 'Entregado' ? 'var(--green-emerald-light)' : 
                                 p.estado === 'Cancelado' ? '#e74c3c' : 
                                 p.estado === 'Preparando' ? '#3498db' : 
                                 '#f1c40f',
                          border: `1px solid ${
                            p.estado === 'Pagado' || p.estado === 'Entregado' ? 'var(--green-emerald-light)' : 
                            p.estado === 'Cancelado' ? '#e74c3c' : 
                            p.estado === 'Preparando' ? '#3498db' : 
                            '#f1c40f'
                          }`,
                          padding: '6px 10px',
                          borderRadius: '6px',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          outline: 'none',
                          fontSize: '0.85rem'
                        }}
                      >
                        <option value="Pendiente" style={{color: '#000'}}>🟡 Pendiente</option>
                        <option value="Preparando" style={{color: '#000'}}>🔵 Preparando</option>
                        <option value="Pagado" style={{color: '#000'}}>🟢 Pagado</option>
                        <option value="Entregado" style={{color: '#000'}}>✨ Entregado</option>
                        <option value="Cancelado" style={{color: '#000'}}>🔴 Cancelado</option>
                      </select>
                    </td>

                    {/* Acciones */}
                    <td style={{ ...tableCellStyle, verticalAlign: 'top', textAlign: 'center' }}>
                      <div style={{ display: 'flex', gap: '5px', justifyContent: 'center' }}>
                        <button 
                          onClick={() => setTicketDetalleModal(p)}
                          className="btn-outline-gold"
                          style={{ padding: '5px 8px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                          title="Ver comprobante y detalle completo"
                        >
                          👁️ Ver
                        </button>
                        <button 
                          type="button"
                          onClick={() => {
                            printThermalTicket({
                              tipo: 'producto',
                              folio: `LR-${String(p.id).padStart(4, '0')}`,
                              fecha: p.fecha_creacion,
                              cliente: p.cliente || 'Cliente Tienda',
                              rut: p.cliente_rut,
                              telefono: p.cliente_telefono,
                              items: (p.detalles || []).map(d => ({
                                nombre: d.producto || 'Producto',
                                cantidad: Number(d.cantidad) || 1,
                                precio: Number(d.precio_unitario) || 0,
                                subtotal: (Number(d.precio_unitario) || 0) * (Number(d.cantidad) || 1)
                              })),
                              subtotal: Number(p.total) || 0,
                              descuento: 0,
                              total: Number(p.total) || 0,
                              metodoPago: p.metodo_pago || 'Tienda / Local',
                              estado: p.estado || 'Pagado'
                            });
                          }}
                          className="btn-outline-gold"
                          style={{ padding: '5px 8px', fontSize: '0.78rem', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          title="Imprimir boleta térmica POS-80 inmediatamente"
                        >
                          🖨️ Imprimir
                        </button>
                        <button 
                          type="button"
                          onClick={() => handleEliminarVentaCaja({ id: p.id, tipo: 'producto', folio: `LR-${String(p.id).padStart(4, '0')}`, cliente: p.cliente })}
                          style={{ 
                            padding: '5px 8px', 
                            fontSize: '0.78rem', 
                            whiteSpace: 'nowrap', 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            gap: '3px',
                            background: 'rgba(231, 76, 60, 0.15)',
                            border: '1px solid rgba(231, 76, 60, 0.4)',
                            color: '#e74c3c',
                            borderRadius: '6px',
                            cursor: 'pointer'
                          }}
                          title="Eliminar ticket y devolver artículos a inventario"
                        >
                          🗑️
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {pedidosOrdenados.length === 0 && (
                <tr>
                  <td colSpan="6" style={{ ...tableCellStyle, textAlign: 'center', padding: '40px', color: '#888' }}>
                    <div style={{ fontSize: '2.5rem', marginBottom: '10px' }}>🔍</div>
                    <div style={{ fontSize: '1rem', color: '#fff', marginBottom: '5px' }}>No se encontraron tickets con los filtros actuales.</div>
                    <div style={{ fontSize: '0.85rem', color: '#888' }}>Intenta cambiar los términos de búsqueda o ampliar el rango de fechas.</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'transparent', zIndex: 100, display: 'flex', flexDirection: isMobile ? 'column' : 'row', color: '#fff', fontFamily: "'Montserrat', sans-serif", overflow: 'hidden' }}>
       <div className="barber-pole-bg" style={{ zIndex: -1 }}></div>

       {/* Overlay para móvil cuando el sidebar está abierto */}
       {isMobile && mobileSidebarOpen && (
         <div 
           onClick={() => setMobileSidebarOpen(false)}
           style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', zIndex: 998, animation: 'fadeIn 0.2s ease' }}
         />
       )}

       {/* Barra Superior + Pestañas Rápidas para Móviles */}
       {isMobile && (
         <div style={{ background: 'rgba(18, 18, 18, 0.97)', backdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(212, 175, 55, 0.25)', zIndex: 900, flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
           <div style={{ padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
             <button 
               onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
               style={{ background: 'rgba(212, 175, 55, 0.15)', border: '1px solid var(--gold-jewel)', color: 'var(--gold-jewel)', width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem', cursor: 'pointer' }}
               title="Abrir Menú"
             >
               {mobileSidebarOpen ? '✕' : '☰'}
             </button>
             <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
               <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ height: '26px', objectFit: 'contain' }} />
               <span style={{ fontSize: '0.88rem', color: 'var(--gold-jewel)', fontWeight: 'bold', letterSpacing: '0.5px' }}>
                 {currentTabInfo.icon} {currentTabInfo.label}
               </span>
             </div>
             <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
               <BotonActualizarApp estilo="header" texto="" style={{ padding: '6px 8px' }} />
               <button 
                 onClick={logout}
                 style={{ background: 'rgba(231, 76, 60, 0.12)', border: '1px solid rgba(231, 76, 60, 0.4)', borderRadius: '8px', color: '#e74c3c', fontSize: '1rem', cursor: 'pointer', padding: '5px 8px' }}
                 title="Salir"
               >
                 🚪
               </button>
             </div>
           </div>

           {/* Barra Horizontal Deslizable de Pestañas Rápidas (Acceso a 1 Toque en Celular) */}
           <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', padding: '6px 10px 8px', WebkitOverflowScrolling: 'touch', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
             {navTabs.map((item) => {
               const isActive = tab === item.id;
               return (
                 <button
                   key={item.id}
                   type="button"
                   onClick={() => {
                     setTab(item.id);
                     setMobileSidebarOpen(false);
                   }}
                   style={{
                     padding: '6px 12px',
                     borderRadius: '18px',
                     border: isActive ? '1.5px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.12)',
                     background: isActive ? 'linear-gradient(135deg, var(--gold-jewel), #b8860b)' : 'rgba(255,255,255,0.05)',
                     color: isActive ? '#000' : '#ccc',
                     fontWeight: 'bold',
                     fontSize: '0.76rem',
                     whiteSpace: 'nowrap',
                     cursor: 'pointer',
                     display: 'flex',
                     alignItems: 'center',
                     gap: '5px',
                     flexShrink: 0,
                     boxShadow: isActive ? '0 2px 10px rgba(212,175,55,0.35)' : 'none'
                   }}
                 >
                   <span>{item.icon}</span>
                   <span>{item.label}</span>
                 </button>
               );
             })}
           </div>
         </div>
       )}

       {/* Sidebar Autoajustable (Drawer en móvil, Compacto/Extensible en Desktop) */}
       <div 
         style={{ 
           width: isMobile ? '270px' : (isCompact ? '74px' : '250px'),
           position: isMobile ? 'fixed' : 'relative',
           top: 0,
           bottom: 0,
           left: 0,
           zIndex: isMobile ? 999 : 100,
           transform: isMobile ? (mobileSidebarOpen ? 'translateX(0)' : 'translateX(-100%)') : 'none',
           transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), width 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
           background: 'rgba(22, 22, 22, 0.95)', 
           backdropFilter: 'blur(16px)', 
           borderRight: '1px solid rgba(255,255,255,0.1)', 
           display: 'flex', 
           flexDirection: 'column',
           boxShadow: isMobile && mobileSidebarOpen ? '4px 0 30px rgba(0,0,0,0.85)' : 'none',
           height: '100%',
           flexShrink: 0
         }}
       >
          {/* Header del Sidebar */}
          <div style={{ padding: isCompact ? '18px 8px' : '20px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)', textAlign: 'center', position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
             {!isCompact ? (
               <>
                 <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ maxWidth: '120px', height: 'auto', marginBottom: '6px' }} />
                 <span style={{ fontSize: '0.72rem', color: 'var(--gold-jewel)', textTransform: 'uppercase', letterSpacing: '2.5px', fontWeight: 'bold' }}>Back-Office</span>
               </>
             ) : (
               <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ width: '38px', height: 'auto' }} title="La Romana Back-Office" />
             )}

             {/* Botón para colapsar/expandir en Desktop/Tablet */}
             {!isMobile && (
               <button 
                 onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                 style={{
                   position: 'absolute',
                   right: isCompact ? '50%' : '10px',
                   top: isCompact ? 'auto' : '14px',
                   bottom: isCompact ? '-12px' : 'auto',
                   transform: isCompact ? 'translateX(50%)' : 'none',
                   background: 'rgba(212, 175, 55, 0.2)',
                   border: '1px solid var(--gold-jewel)',
                   color: 'var(--gold-jewel)',
                   borderRadius: '50%',
                   width: '24px',
                   height: '24px',
                   display: 'flex',
                   alignItems: 'center',
                   justifyContent: 'center',
                   fontSize: '0.75rem',
                   cursor: 'pointer',
                   zIndex: 2,
                   transition: 'all 0.2s'
                 }}
                 title={isCompact ? "Expandir Menú" : "Colapsar Menú"}
               >
                 {isCompact ? '▶' : '◀'}
               </button>
             )}

             {/* Botón cerrar en móvil */}
             {isMobile && (
               <button 
                 onClick={() => setMobileSidebarOpen(false)}
                 style={{
                   position: 'absolute',
                   right: '12px',
                   top: '14px',
                   background: 'transparent',
                   border: 'none',
                   color: '#aaa',
                   fontSize: '1.2rem',
                   cursor: 'pointer'
                 }}
               >
                 ✕
               </button>
             )}
          </div>

          {/* Menú de Navegación con Scroll Independiente */}
          <div style={{ flex: 1, padding: '12px 0', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
             {navTabs.map((item) => {
               const isActive = tab === item.id;
               return (
                 <button 
                   key={item.id}
                   onClick={() => {
                     setTab(item.id);
                     if (isMobile) setMobileSidebarOpen(false);
                   }} 
                   style={sidebarBtnStyle(isActive)}
                   title={isCompact ? item.label : undefined}
                 >
                   <span style={{ fontSize: isCompact ? '1.3rem' : '1.1rem', width: isCompact ? 'auto' : '24px', textAlign: 'center', display: 'inline-block' }}>{item.icon}</span>
                   {!isCompact && <span>{item.label}</span>}
                 </button>
               );
             })}
          </div>

          {/* Footer del Sidebar con Perfil y Logout */}
          <div style={{ padding: isCompact ? '14px 6px' : '16px', borderTop: '1px solid rgba(255,255,255,0.08)', background: 'rgba(15,15,15,0.4)' }}>
             {!isCompact ? (
               <>
                 <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                     <img 
                       src={resolveImageUrl(session?.usuario?.foto_perfil, 'https://i.pravatar.cc/100')} 
                       alt="Admin" 
                       style={{ width: 36, height: 36, borderRadius: '50%', border: '2px solid var(--gold-jewel)', objectFit: 'cover' }} 
                       onError={(e) => { e.target.src = 'https://i.pravatar.cc/100'; }}
                     />
                     <div style={{ overflow: 'hidden' }}>
                       <div style={{ fontSize: '0.85rem', fontWeight: 'bold', color: '#fff', textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden' }}>{session?.usuario?.nombre || 'Administrador'}</div>
                       <div style={{ fontSize: '0.7rem', color: '#888', textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden' }}>{session?.usuario?.email}</div>
                     </div>
                 </div>
                 <BotonActualizarApp estilo="header" texto="Actualizar App" style={{ width: '100%', marginBottom: '8px', justifyContent: 'center' }} />
                 <button onClick={logout} style={{ width: '100%', padding: '8px 12px', background: 'transparent', border: '1px solid #e74c3c', color: '#e74c3c', borderRadius: '6px', cursor: 'pointer', transition: 'all 0.2s', fontWeight: 'bold', fontSize: '0.82rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }} onMouseEnter={e => {e.currentTarget.style.background = '#e74c3c'; e.currentTarget.style.color = '#fff'}} onMouseLeave={e => {e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#e74c3c'}}>
                   <span>🚪</span> Cerrar Sesión
                 </button>
               </>
             ) : (
               <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                 <img 
                   src={resolveImageUrl(session?.usuario?.foto_perfil, 'https://i.pravatar.cc/100')} 
                   alt="Admin" 
                   style={{ width: 34, height: 34, borderRadius: '50%', border: '2px solid var(--gold-jewel)', objectFit: 'cover' }} 
                   title={session?.usuario?.nombre || 'Administrador'} 
                   onError={(e) => { e.target.src = 'https://i.pravatar.cc/100'; }}
                 />
                 <button onClick={logout} style={{ background: 'transparent', border: 'none', color: '#e74c3c', fontSize: '1.2rem', cursor: 'pointer', padding: '4px' }} title="Cerrar Sesión">
                   🚪
                 </button>
               </div>
             )}
          </div>
       </div>

       {/* Área de Contenido Principal Autoajustable */}
       <div style={{ flex: 1, height: '100%', padding: isMobile ? '16px 12px 60px' : '30px 40px', overflowY: 'auto', background: 'transparent', width: '100%' }}>
         <ErrorBoundary fallbackTitle={`Error cargando sección ${currentTabInfo.label}`}>
           {tab === 'dashboard' && renderDashboard()}
           {tab === 'calendario' && renderCalendario()}
           {tab === 'analitica' && renderAnalitica()}
           {tab === 'servicios' && renderServicios()}
           {tab === 'bodega' && renderBodega()}
           {tab === 'equipo' && renderEquipo()}
           {tab === 'pedidos' && renderPedidos()}
           {tab === 'caja' && renderCaja()}
           {tab === 'crm' && renderCRM()}
         </ErrorBoundary>
       </div>

        {/* Modal Nueva Cita (Flotante Centrado con Backdrop en Raíz y Soporte de Cobro Inmediato) */}
        {showModalCita && (
          <div style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.88)',
            backdropFilter: 'blur(5px)',
            zIndex: 1300,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '15px'
          }}>
            <div style={{
              background: '#181818',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '620px',
              maxHeight: '92vh',
              overflowY: 'auto',
              border: '2px solid var(--gold-jewel)',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0,0,0,0.95)',
              animation: 'fadeIn 0.2s ease-out'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '14px', marginBottom: '18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.6rem' }}>📅</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.25rem' }}>
                      Agendar o Registrar Cita
                    </h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
                      Programa citas o cobra en el acto por orden de llegada
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModalCita(false)}
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleAgendarCita} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '15px' }}>
                
                {/* Fecha */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    📅 Fecha de la Cita *
                  </label>
                  <input
                    type="date"
                    min="2024-01-01"
                    max="2035-12-31"
                    required
                    className="input-field"
                    style={{ margin: 0 }}
                    value={nuevaCitaForm.fecha}
                    onChange={e => {
                      const newF = e.target.value;
                      const hoyActual = toYMD(new Date());
                      const esPas = newF < hoyActual;
                      setNuevaCitaForm({
                        ...nuevaCitaForm,
                        fecha: newF,
                        marcar_pagada: esPas ? true : nuevaCitaForm.marcar_pagada
                      });
                    }}
                  />
                </div>

                {/* Hora */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    🕒 Hora de la Cita *
                  </label>
                  <select
                    className="input-field"
                    style={{ margin: 0 }}
                    value={nuevaCitaForm.hora}
                    onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, hora: e.target.value })}
                    required
                  >
                    {HORAS_CALENDARIO.map(h => (
                      <option key={h} value={h}>{h} hrs</option>
                    ))}
                  </select>
                </div>

                {/* Nombre y Apellido con Autocompletado y Búsqueda en Vivo */}
                <div style={{ position: 'relative' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label style={{ fontSize: '0.82rem', color: clienteCitaEncontrado ? '#2ecc71' : 'var(--gold-jewel)', fontWeight: 'bold' }}>
                      👤 Nombre y Apellido *
                    </label>
                    {buscandoClienteCita && (
                      <span style={{ fontSize: '0.74rem', color: 'var(--gold-jewel)', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <span>⏳</span> Buscando...
                      </span>
                    )}
                    {clienteCitaEncontrado && (
                      <span style={{ fontSize: '0.74rem', color: '#2ecc71', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <span>✅</span> Cliente en cartera
                      </span>
                    )}
                  </div>
                  
                  <input
                    className="input-field"
                    style={{
                      margin: 0,
                      borderColor: clienteCitaEncontrado ? '#2ecc71' : undefined,
                      boxShadow: clienteCitaEncontrado ? '0 0 10px rgba(46, 204, 113, 0.25)' : undefined
                    }}
                    placeholder="Ej: Carlos Pérez"
                    value={nuevaCitaForm.nombre}
                    onChange={e => handleNombreChangeCita(e.target.value)}
                    onFocus={() => sugerenciasCitaRut.length > 0 && setShowDropdownCitaRut(true)}
                    required
                  />

                  {/* Dropdown Flotante de Sugerencias en Vivo (Solo Nombre y Apellido) */}
                  {showDropdownCitaRut && sugerenciasCitaRut.length > 0 && (
                    <div style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      background: '#181818',
                      border: '2px solid var(--gold-jewel)',
                      borderRadius: '10px',
                      zIndex: 3000,
                      boxShadow: '0 15px 40px rgba(0,0,0,0.95)',
                      maxHeight: '230px',
                      overflowY: 'auto',
                      marginTop: '4px'
                    }}>
                      <div style={{
                        padding: '7px 12px',
                        background: 'rgba(212,175,55,0.15)',
                        fontSize: '0.74rem',
                        color: 'var(--gold-jewel)',
                        fontWeight: 'bold',
                        borderBottom: '1px solid rgba(255,255,255,0.1)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}>
                        <span>👇 Selecciona tu nombre:</span>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setShowDropdownCitaRut(false); }}
                          style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer', fontSize: '1rem', padding: 0 }}
                        >
                          ×
                        </button>
                      </div>
                      {sugerenciasCitaRut.map(cli => (
                        <div
                          key={cli.id}
                          onClick={() => seleccionarSugerenciaCita(cli)}
                          style={{
                            padding: '10px 14px',
                            cursor: 'pointer',
                            borderBottom: '1px solid rgba(255,255,255,0.06)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            transition: 'background 0.15s ease'
                          }}
                          onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(212, 175, 55, 0.2)'}
                          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                        >
                          <div style={{ fontWeight: 'bold', color: '#fff', fontSize: '0.92rem' }}>
                            👤 {cli.nombre}
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <span style={{
                              background: 'rgba(46, 204, 113, 0.15)',
                              color: '#2ecc71',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '0.74rem',
                              fontWeight: 'bold',
                              border: '1px solid rgba(46, 204, 113, 0.3)'
                            }}>
                              {cli.cortes_acumulados || 0} cortes
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* WhatsApp / Teléfono */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    📱 WhatsApp / Teléfono
                  </label>
                  <input
                    className="input-field"
                    style={{ margin: 0 }}
                    placeholder="Ej: +56912345678"
                    value={nuevaCitaForm.telefono}
                    onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, telefono: e.target.value })}
                  />
                </div>

                {/* Barbero */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px' }}>
                    Barbero Asignado *
                  </label>
                  <select
                    className="input-field"
                    style={{ margin: 0 }}
                    value={nuevaCitaForm.trabajador_id || (trabajadores[0]?.id || '')}
                    onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, trabajador_id: e.target.value })}
                    required
                  >
                    <option value="">-- Selecciona Barbero --</option>
                    {trabajadores.map(t => (
                      <option key={t.id} value={t.id}>💈 {t.nombre}</option>
                    ))}
                  </select>
                </div>

                {/* Servicio */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px' }}>
                    Servicio a Realizar
                  </label>
                  <select
                    className="input-field"
                    style={{ margin: 0 }}
                    value={nuevaCitaForm.servicio_id}
                    onChange={e => {
                      const sId = e.target.value;
                      const sFound = servicios.find(s => String(s.id) === String(sId));
                      setNuevaCitaForm({
                        ...nuevaCitaForm,
                        servicio_id: sId,
                        monto: sFound ? sFound.precio : nuevaCitaForm.monto
                      });
                    }}
                  >
                    <option value="">Selecciona Servicio...</option>
                    {servicios.map(s => (
                      <option key={s.id} value={s.id}>{s.nombre} (${Number(s.precio).toLocaleString('es-CL')})</option>
                    ))}
                  </select>
                </div>

                {/* Monto */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px' }}>
                    Monto / Precio ($)
                  </label>
                  <input
                    type="number"
                    className="input-field"
                    style={{ margin: 0 }}
                    min="0"
                    step="500"
                    placeholder="Ej: 14000"
                    value={nuevaCitaForm.monto}
                    onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, monto: e.target.value })}
                  />
                </div>

                {/* Panel de Cobro Inmediato / Retroactivo */}
                <div style={{
                  gridColumn: '1 / -1',
                  background: nuevaCitaForm.marcar_pagada ? 'rgba(46, 204, 113, 0.1)' : 'rgba(212, 175, 55, 0.08)',
                  border: nuevaCitaForm.marcar_pagada ? '1px solid #2ecc71' : '1px solid rgba(212, 175, 55, 0.3)',
                  borderRadius: '12px',
                  padding: '16px',
                  transition: 'all 0.2s ease'
                }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontWeight: 'bold', color: nuevaCitaForm.marcar_pagada ? '#2ecc71' : 'var(--gold-jewel)', fontSize: '0.95rem' }}>
                    <input
                      type="checkbox"
                      checked={nuevaCitaForm.marcar_pagada}
                      onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, marcar_pagada: e.target.checked })}
                      style={{ width: '20px', height: '20px', accentColor: '#2ecc71' }}
                    />
                    ⚡ Registrar Cita como ya Realizada y Cobrada (Inmediata o de Días Pasados)
                  </label>
                  <div style={{ fontSize: '0.78rem', color: '#aaa', marginTop: '6px', marginLeft: '30px' }}>
                    {nuevaCitaForm.fecha < toYMD(new Date())
                      ? '⚠️ Esta cita es de una fecha anterior: al guardarla se registrará como Completada y Pagada, sumando a los ingresos históricos y al contador de cortes del cliente.'
                      : 'Permite registrar la cita inmediatamente pagada sin tener que pasar por la sala de espera.'}
                  </div>

                  {nuevaCitaForm.marcar_pagada && (
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '12px', marginTop: '14px', paddingTop: '14px', borderTop: '1px dashed rgba(46, 204, 113, 0.3)' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.8rem', color: '#ccc', marginBottom: '4px' }}>Método de Pago *</label>
                        <select
                          className="input-field"
                          style={{ margin: 0 }}
                          value={nuevaCitaForm.metodo_pago}
                          onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, metodo_pago: e.target.value })}
                        >
                          <option value="Efectivo">💵 Efectivo</option>
                          <option value="Transferencia">📲 Transferencia</option>
                          <option value="Tarjeta de Débito">💳 Tarjeta de Débito</option>
                          <option value="Tarjeta de Crédito">💳 Tarjeta de Crédito</option>
                        </select>
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '0.8rem', color: '#ccc', marginBottom: '4px' }}>Descuento Aplicado ($)</label>
                        <input
                          type="number"
                          min="0"
                          step="500"
                          className="input-field"
                          style={{ margin: 0 }}
                          placeholder="0"
                          value={nuevaCitaForm.descuento}
                          onChange={e => setNuevaCitaForm({ ...nuevaCitaForm, descuento: e.target.value })}
                        />
                      </div>

                      <div style={{ gridColumn: '1 / -1', background: 'rgba(46, 204, 113, 0.2)', border: '1px solid #2ecc71', borderRadius: '8px', padding: '10px 14px', textAlign: 'center', color: '#2ecc71', fontWeight: 'bold', fontSize: '0.95rem' }}>
                        💰 Total Neto a Registrar como Cobrado: ${Math.max(0, (Number(nuevaCitaForm.monto) || 0) - (Number(nuevaCitaForm.descuento) || 0)).toLocaleString('es-CL')} ({nuevaCitaForm.metodo_pago})
                      </div>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
                  <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '10px' }}>
                    {!nuevaCitaForm.marcar_pagada && (
                      <button
                        type="button"
                        onClick={(e) => handleAgendarCita(e, true)}
                        style={{
                          flex: 1.2,
                          padding: '12px',
                          fontWeight: 'bold',
                          fontSize: '0.95rem',
                          background: 'linear-gradient(135deg, #2ecc71, #27ae60)',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '8px',
                          cursor: 'pointer',
                          boxShadow: '0 4px 15px rgba(46, 204, 113, 0.35)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px'
                        }}
                      >
                        ⚡ Agendar y Cobrar Ahora
                      </button>
                    )}
                    <button
                      type="submit"
                      className="btn-primary"
                      style={{ flex: 1, padding: '12px', fontWeight: 'bold', fontSize: '0.95rem' }}
                    >
                      💾 {nuevaCitaForm.marcar_pagada ? 'Guardar y Registrar como Cobrada' : 'Solo Agendar'}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn-outline-gold"
                    style={{ width: '100%', padding: '10px', color: '#aaa', borderColor: '#555' }}
                    onClick={() => setShowModalCita(false)}
                  >
                    Cancelar
                  </button>
                </div>

              </form>
            </div>
          </div>
        )}

        {/* Modal Detalle de Cita (Flotante Centrado en Raíz) */}
        {citaDetalleModal && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(5px)', zIndex: 1250, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '16px', width: '100%', maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '24px', boxShadow: '0 20px 50px rgba(0,0,0,0.95)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '12px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.6rem' }}>💈</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.15rem' }}>
                      Cita #{citaDetalleModal.id}
                    </h3>
                    <span style={{ fontSize: '0.78rem', color: '#aaa' }}>
                      {citaDetalleModal.fecha} a las {citaDetalleModal.hora?.substring(0,5)} hrs
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setCitaDetalleModal(null)}
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              {/* Cita Info Grid */}
              <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: '10px', padding: '14px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#aaa' }}>Cliente:</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ color: '#fff' }}>👤 {citaDetalleModal.cliente}</strong>
                    <button
                      type="button"
                      onClick={() => {
                        const actual = citaDetalleModal.cliente?.startsWith('Cliente ') ? '' : citaDetalleModal.cliente;
                        setNuevoNombreClienteModal(actual || '');
                        setEditandoClienteModal(!editandoClienteModal);
                      }}
                      style={{
                        background: 'rgba(212, 175, 55, 0.15)',
                        border: '1px solid var(--gold-jewel)',
                        color: 'var(--gold-jewel)',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        fontSize: '0.72rem',
                        padding: '2px 6px',
                        fontWeight: 'bold'
                      }}
                      title="Modificar nombre del cliente en cartera"
                    >
                      ✏️ Editar
                    </button>
                  </div>
                </div>

                {editandoClienteModal && (
                  <div style={{ 
                    background: 'rgba(0,0,0,0.5)', 
                    border: '1px solid var(--gold-jewel)', 
                    borderRadius: '8px', 
                    padding: '8px 10px', 
                    display: 'flex', 
                    flexDirection: 'column', 
                    gap: '6px' 
                  }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>
                      Modificar nombre en la cartera de clientes:
                    </span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        type="text"
                        className="input-field"
                        value={nuevoNombreClienteModal}
                        onChange={e => setNuevoNombreClienteModal(e.target.value)}
                        placeholder="Nombre completo del cliente"
                        style={{ margin: 0, padding: '5px 8px', fontSize: '0.82rem', flex: 1 }}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ padding: '4px 12px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                        onClick={handleGuardarNombreClienteModal}
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        className="btn-outline-gold"
                        style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                        onClick={() => setEditandoClienteModal(false)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
                {citaDetalleModal.cliente_telefono && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#aaa' }}>WhatsApp / Teléfono:</span>
                    <span>📱 {citaDetalleModal.cliente_telefono}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#aaa' }}>Barbero:</span>
                  <strong style={{ color: '#fff' }}>💈 {citaDetalleModal.trabajador}</strong>
                </div>
                {citaDetalleModal.servicios_nombres && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#aaa' }}>Servicios:</span>
                    <span style={{ color: '#ddd' }}>✂️ {citaDetalleModal.servicios_nombres}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                  <span style={{ color: '#aaa' }}>Estado:</span>
                  <span style={{
                    padding: '3px 10px',
                    borderRadius: '10px',
                    fontWeight: 'bold',
                    fontSize: '0.78rem',
                    background: citaDetalleModal.estado === 'Completada' ? 'rgba(46, 204, 113, 0.2)' : (citaDetalleModal.estado === 'Cancelada' ? 'rgba(231, 76, 60, 0.2)' : 'rgba(212, 175, 55, 0.2)'),
                    color: citaDetalleModal.estado === 'Completada' ? '#2ecc71' : (citaDetalleModal.estado === 'Cancelada' ? '#e74c3c' : 'var(--gold-jewel)')
                  }}>
                    {citaDetalleModal.estado}
                  </span>
                </div>
                {citaDetalleModal.metodo_pago && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#aaa' }}>Método de Pago:</span>
                    <strong style={{ color: '#2ecc71' }}>{citaDetalleModal.metodo_pago}</strong>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1rem', marginTop: '6px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                  <span style={{ fontWeight: 'bold' }}>Total Cobrado / Pagado:</span>
                  <strong style={{ color: 'var(--gold-jewel)', fontSize: '1.15rem' }}>
                    ${Number(citaDetalleModal.total_pagado || citaDetalleModal.subtotal || 14000).toLocaleString('es-CL')}
                  </strong>
                </div>
              </div>

              {/* Botones de Acción */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    const subVal = Number(citaDetalleModal.subtotal) > 0 ? Number(citaDetalleModal.subtotal) : (Number(citaDetalleModal.total_pagado) > 0 ? Number(citaDetalleModal.total_pagado) : 14000);
                    const descVal = Number(citaDetalleModal.descuento) || 0;
                    const totVal = Number(citaDetalleModal.total_pagado) > 0 ? Number(citaDetalleModal.total_pagado) : Math.max(0, subVal - descVal);
                    printThermalTicket({
                      tipo: 'corte',
                      folio: `LR-CITA-${String(citaDetalleModal.id).padStart(4, '0')}`,
                      fecha: `${citaDetalleModal.fecha} ${citaDetalleModal.hora?.substring(0,5) || ''}`,
                      cliente: citaDetalleModal.cliente,
                      rut: citaDetalleModal.cliente_rut,
                      telefono: citaDetalleModal.cliente_telefono,
                      barbero: citaDetalleModal.trabajador,
                      items: [
                        {
                          nombre: citaDetalleModal.servicios_nombres || 'Corte de Cabello / Barbería',
                          cantidad: 1,
                          precio: subVal,
                          subtotal: subVal
                        }
                      ],
                      subtotal: subVal,
                      descuento: descVal,
                      total: totVal,
                      metodoPago: citaDetalleModal.metodo_pago || 'Efectivo',
                      estado: citaDetalleModal.estado === 'Completada' ? 'PAGADO' : (citaDetalleModal.estado || 'REGISTRADO'),
                      cortesAcumulados: citaDetalleModal.cortes_acumulados
                    });
                  }}
                  className="btn-outline-gold"
                  style={{ padding: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontWeight: 'bold', fontSize: '0.9rem' }}
                >
                  🖨️ Imprimir Boleta / Ticket Térmico (POS-80)
                </button>

                {(citaDetalleModal.estado === 'Pendiente' || citaDetalleModal.estado === 'Terminado_Esperando_Pago') && (
                  <button
                    type="button"
                    onClick={() => {
                      const subVal = Number(citaDetalleModal.subtotal) > 0 ? Number(citaDetalleModal.subtotal) : (Number(citaDetalleModal.total_pagado) > 0 ? Number(citaDetalleModal.total_pagado) : 14000);
                      setCobroActivo({
                        ...citaDetalleModal,
                        subtotal: subVal,
                        barbero: citaDetalleModal.trabajador,
                        descuento: Number(citaDetalleModal.descuento) || 0,
                        metodo: citaDetalleModal.metodo_pago || 'Efectivo',
                        decant_producto_id: ''
                      });
                      setCitaDetalleModal(null);
                    }}
                    className="btn-primary"
                    style={{ padding: '12px', fontWeight: 'bold' }}
                  >
                    💰 Cobrar y Finalizar Cita Ahora
                  </button>
                )}

                {citaDetalleModal.estado !== 'Cancelada' && (
                  <button
                    type="button"
                    disabled={actualizandoCita}
                    onClick={() => handleCambiarEstadoCita(citaDetalleModal.id, 'Cancelada')}
                    style={{
                      padding: '10px',
                      background: 'rgba(231, 76, 60, 0.15)',
                      border: '1px solid #e74c3c',
                      color: '#e74c3c',
                      borderRadius: '8px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    ❌ Marcar como Cancelada
                  </button>
                )}

                {citaDetalleModal.estado === 'Cancelada' && (
                  <button
                    type="button"
                    disabled={actualizandoCita}
                    onClick={() => handleCambiarEstadoCita(citaDetalleModal.id, 'Pendiente')}
                    className="btn-outline-gold"
                    style={{ padding: '10px' }}
                  >
                    🔄 Reactivar como Pendiente
                  </button>
                )}

                <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                  <button
                    type="button"
                    disabled={actualizandoCita}
                    onClick={() => handleEliminarCita(citaDetalleModal.id)}
                    style={{
                      flex: 1,
                      padding: '8px',
                      background: 'transparent',
                      border: '1px solid #555',
                      color: '#888',
                      borderRadius: '6px',
                      fontSize: '0.78rem',
                      cursor: 'pointer'
                    }}
                  >
                    🗑️ Eliminar Cita
                  </button>
                  <button
                    type="button"
                    className="btn-outline-gold"
                    style={{ flex: 1, padding: '8px' }}
                    onClick={() => setCitaDetalleModal(null)}
                  >
                    Cerrar
                  </button>
                </div>
              </div>

            </div>
          </div>
        )}

       {/* Modal Cobro */}
       {cobroActivo && (() => {
         const subVal = Number(cobroActivo.subtotal) || 0;
         const prodExtraVal = Number(cobroActivo.producto_adicional_precio) || 0;
         const descVal = Number(cobroActivo.descuento) || 0;
         const totVal = Math.max(0, (subVal + prodExtraVal) - descVal);

         return (
         <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
           <div style={{ background: '#1a1a1a', padding: '25px', borderRadius: '14px', width: '100%', maxWidth: '440px', border: '2px solid var(--gold-jewel)', maxHeight: '90vh', overflowY: 'auto' }}>
             <h3 style={{ margin: '0 0 15px 0', color: 'var(--gold-jewel)' }}>💰 Cobrar Cita</h3>
             <div style={{ marginBottom: '12px', background: 'rgba(255,255,255,0.04)', padding: '10px', borderRadius: '8px', fontSize: '0.85rem' }}>
               <div style={{ color: '#fff', fontWeight: 'bold' }}>👤 {cobroActivo.cliente}</div>
               <div style={{ color: '#aaa', marginTop: '2px' }}>💈 Barbero: <strong style={{ color: 'var(--gold-jewel)' }}>{cobroActivo.barbero || cobroActivo.trabajador}</strong></div>
             </div>
             
             <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.82rem', color: '#aaa' }}>Monto del Servicio / Corte ($):</label>
                <input 
                  type="number" 
                  className="input-field" 
                  min="0" 
                  step="500" 
                  placeholder="Ej: 14000" 
                  value={cobroActivo.subtotal !== undefined && cobroActivo.subtotal !== null ? cobroActivo.subtotal : ''} 
                  onChange={e => setCobroActivo({ ...cobroActivo, subtotal: Number(e.target.value) || 0 })} 
                  style={{ margin: 0 }}
                />
             </div>

             {/* Agregar Producto / Perfume Adicional a la Cita */}
             <div style={{ marginBottom: '12px' }}>
               <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.82rem', color: 'var(--gold-jewel)' }}>
                 🛍️ Agregar Producto / Perfume (Opcional):
               </label>
               <select 
                 className="input-field" 
                 value={cobroActivo.decant_producto_id || ''} 
                 onChange={e => {
                   const prodId = e.target.value;
                   const prodObj = (productos || []).find(p => String(p.id) === String(prodId));
                   const pPrecio = prodObj ? (parseFloat(String(prodObj.precio).replace(/[^0-9.-]+/g, '')) || 0) : 0;
                   setCobroActivo({
                     ...cobroActivo,
                     decant_producto_id: prodId,
                     producto_adicional_precio: pPrecio,
                     producto_adicional_nombre: prodObj ? prodObj.nombre : ''
                   });
                 }}
                 style={{ margin: 0, fontSize: '0.85rem' }}
               >
                 <option value="">-- Sin producto adicional --</option>
                 {(productos || []).filter(p => Number(p.stock) > 0).map(p => {
                   const pNum = parseFloat(String(p.precio).replace(/[^0-9.-]+/g, '')) || 0;
                   return (
                     <option key={p.id} value={p.id} style={{ color: '#000' }}>
                       {p.nombre} (+${pNum.toLocaleString('es-CL')}) - {p.stock} unid
                     </option>
                   );
                 })}
               </select>
             </div>

             <div style={{ marginBottom: '12px' }}>
               <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.82rem', color: '#aaa' }}>Descuento (Monto $):</label>
               <input 
                 type="number" 
                 className="input-field" 
                 value={cobroActivo.descuento || 0} 
                 onChange={e => setCobroActivo({...cobroActivo, descuento: Number(e.target.value)})} 
                 style={{ margin: 0 }}
               />
             </div>

             <div style={{ marginBottom: '14px', background: 'rgba(212, 175, 55, 0.12)', border: '1px solid var(--gold-jewel)', padding: '10px 14px', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
               <span style={{ fontWeight: 'bold', fontSize: '0.9rem' }}>TOTAL A COBRAR:</span>
               <span style={{ color: 'var(--gold-jewel)', fontSize: '1.3rem', fontWeight: 'bold' }}>
                 ${totVal.toLocaleString('es-CL')}
               </span>
             </div>

             <div style={{ marginBottom: '15px' }}>
               <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.82rem', color: '#aaa' }}>Método de Pago:</label>
               <select className="input-field" value={cobroActivo.metodo} onChange={e => setCobroActivo({...cobroActivo, metodo: e.target.value})} style={{ margin: 0 }}>
                 <option value="Efectivo" style={{color: '#000'}}>💵 Efectivo</option>
                 <option value="Transferencia" style={{color: '#000'}}>📱 Transferencia</option>
                 <option value="Tarjeta" style={{color: '#000'}}>💳 Tarjeta (Débito/Crédito)</option>
               </select>
             </div>

             <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <button 
                  className="btn-primary" 
                  style={{ width: '100%', padding: '12px', fontWeight: 'bold', fontSize: '0.95rem' }} 
                  onClick={() => {
                    const ticketItems = [
                      {
                        nombre: cobroActivo.servicios_nombres || 'Corte de Cabello / Barbería',
                        cantidad: 1,
                        precio: subVal,
                        subtotal: subVal
                      }
                    ];
                    if (cobroActivo.decant_producto_id && cobroActivo.producto_adicional_nombre) {
                      ticketItems.push({
                        nombre: cobroActivo.producto_adicional_nombre,
                        cantidad: 1,
                        precio: prodExtraVal,
                        subtotal: prodExtraVal
                      });
                    }

                    try {
                      printThermalTicket({
                        tipo: 'corte',
                        folio: `LR-CITA-${String(cobroActivo.id).padStart(4, '0')}`,
                        cliente: cobroActivo.cliente,
                        rut: cobroActivo.cliente_rut,
                        telefono: cobroActivo.cliente_telefono,
                        barbero: cobroActivo.barbero || cobroActivo.trabajador,
                        items: ticketItems,
                        subtotal: subVal + prodExtraVal,
                        descuento: descVal,
                        total: totVal,
                        metodoPago: cobroActivo.metodo,
                        estado: 'PAGADO'
                      });
                    } catch (ePrint) {
                      console.warn("Impresión térmica omitida:", ePrint);
                    }
                    handleCobrarCaja(cobroActivo.id, subVal + prodExtraVal, descVal, cobroActivo.metodo, cobroActivo.decant_producto_id);
                  }}
                >
                  🖨️ Confirmar Pago e Imprimir Boleta
                </button>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button 
                    className="btn-outline-gold" 
                    style={{ flex: 1, padding: '10px', fontSize: '0.85rem' }} 
                    onClick={() => handleCobrarCaja(cobroActivo.id, subVal + prodExtraVal, descVal, cobroActivo.metodo, cobroActivo.decant_producto_id)}
                  >
                    Solo Cobrar
                  </button>
                  <button 
                    className="btn-outline-gold" 
                    style={{ flex: 1, padding: '10px', color: '#aaa', borderColor: '#555', fontSize: '0.85rem' }} 
                    onClick={() => setCobroActivo(null)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
           </div>
         </div>
         );
       })()}

        {/* Modal Historial CRM Mejorado */}
        {historialCRMActivo && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1300, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ 
              background: '#181818', 
              borderRadius: '16px', 
              width: '100%', 
              maxWidth: '680px', 
              maxHeight: '90vh', 
              border: '2px solid var(--gold-jewel)', 
              boxShadow: '0 20px 50px rgba(0,0,0,0.95)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}>
              
              {/* Header Fijo con Boton de Cierre */}
              <div style={{ padding: '20px 24px', borderBottom: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.03)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ fontSize: '1.8rem' }}>👤</span>
                    <div>
                      <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.25rem' }}>
                        Historial: {historialCRMActivo.nombre}
                      </h3>
                      <div style={{ fontSize: '0.8rem', color: '#aaa', marginTop: '2px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        {historialCRMActivo.telefono && <span>📱 {historialCRMActivo.telefono}</span>}
                        {historialCRMActivo.email && <span>✉️ {historialCRMActivo.email}</span>}
                      </div>
                    </div>
                  </div>
                </div>

                <button 
                  onClick={() => setHistorialCRMActivo(null)} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.8rem', cursor: 'pointer', lineHeight: 1, padding: '0 5px' }}
                  title="Cerrar ventana"
                >
                  ×
                </button>
              </div>

              {/* Barra de Resumen / KPIs */}
              <div style={{ padding: '12px 24px', background: 'rgba(0,0,0,0.4)', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                <div style={{ background: 'rgba(255,255,255,0.04)', padding: '8px 12px', borderRadius: '8px', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.75rem', color: '#aaa' }}>Visitas Totales</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#fff' }}>{historialData.citas?.length || 0}</div>
                </div>
                <div style={{ background: 'rgba(212,175,55,0.08)', padding: '8px 12px', borderRadius: '8px', textAlign: 'center', border: '1px solid rgba(212,175,55,0.2)' }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--gold-jewel)' }}>Cortes este Mes</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>{historialData.cortes_mes || 0}</div>
                </div>
                <div style={{ background: 'rgba(155, 89, 182, 0.1)', padding: '8px 12px', borderRadius: '8px', textAlign: 'center', border: '1px solid rgba(155, 89, 182, 0.25)' }}>
                  <div style={{ fontSize: '0.75rem', color: '#bb86fc' }}>Regalos Recibidos</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#bb86fc' }}>{historialData.recompensas?.length || 0}</div>
                </div>
              </div>

              {/* Selector de Pestanas */}
              <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.1)', background: '#141414' }}>
                <button
                  type="button"
                  onClick={() => setHistorialCRMTab('visitas')}
                  style={{
                    flex: 1,
                    padding: '12px 15px',
                    background: historialCRMTab === 'visitas' ? 'rgba(212,175,55,0.15)' : 'transparent',
                    color: historialCRMTab === 'visitas' ? 'var(--gold-jewel)' : '#888',
                    border: 'none',
                    borderBottom: historialCRMTab === 'visitas' ? '3px solid var(--gold-jewel)' : '3px solid transparent',
                    fontWeight: 'bold',
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px'
                  }}
                >
                  📅 Visitas y Citas ({historialData.citas?.length || 0})
                </button>

                <button
                  type="button"
                  onClick={() => setHistorialCRMTab('regalos')}
                  style={{
                    flex: 1,
                    padding: '12px 15px',
                    background: historialCRMTab === 'regalos' ? 'rgba(155, 89, 182, 0.18)' : 'transparent',
                    color: historialCRMTab === 'regalos' ? '#bb86fc' : '#888',
                    border: 'none',
                    borderBottom: historialCRMTab === 'regalos' ? '3px solid #bb86fc' : '3px solid transparent',
                    fontWeight: 'bold',
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px'
                  }}
                >
                  🎁 Premios y Regalos VIP ({historialData.recompensas?.length || 0})
                </button>
              </div>

              {/* Contenido Scrolleable de las Pestanas */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', maxHeight: '50vh' }}>
                
                {/* Pestana: Visitas */}
                {historialCRMTab === 'visitas' && (
                  <div>
                    {(!historialData.citas || historialData.citas.length === 0) ? (
                      <div style={{ textAlign: 'center', padding: '30px', color: '#888' }}>
                        <div style={{ fontSize: '2rem', marginBottom: '8px' }}>📅</div>
                        No hay visitas registradas para este cliente.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {historialData.citas.map((c, i) => (
                          <div 
                            key={i} 
                            style={{ 
                              background: 'rgba(255,255,255,0.03)', 
                              border: '1px solid rgba(255,255,255,0.07)', 
                              borderRadius: '10px', 
                              padding: '12px 16px',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '10px'
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                                <strong style={{ color: 'var(--gold-jewel)', fontSize: '0.95rem' }}>📅 {c.fecha}</strong>
                                <span style={{ color: '#aaa', fontSize: '0.82rem' }}>🕒 {c.hora?.substring(0,5)} hrs</span>
                                <span style={{ 
                                  fontSize: '0.72rem', 
                                  padding: '2px 8px', 
                                  borderRadius: '10px', 
                                  background: c.estado === 'Completada' ? 'rgba(46,204,113,0.15)' : 'rgba(231,76,60,0.15)',
                                  color: c.estado === 'Completada' ? '#2ecc71' : '#e74c3c',
                                  fontWeight: 'bold'
                                }}>
                                  {c.estado}
                                </span>
                              </div>
                              <div style={{ color: '#ddd', fontSize: '0.84rem' }}>
                                💈 Barbero: <strong style={{ color: '#fff' }}>{c.barbero}</strong>
                              </div>
                              {c.servicios && (
                                <div style={{ color: '#888', fontSize: '0.78rem', marginTop: '2px' }}>
                                  ✂️ {c.servicios}
                                </div>
                              )}
                            </div>

                            <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                              {c.total_pagado && (
                                <div style={{ color: '#2ecc71', fontWeight: 'bold', fontSize: '0.9rem' }}>
                                  ${Number(c.total_pagado).toLocaleString('es-CL')}
                                </div>
                              )}
                              {c.decant_entregado && (
                                <div style={{ fontSize: '0.75rem', background: 'rgba(155, 89, 182, 0.2)', color: '#bb86fc', padding: '2px 8px', borderRadius: '6px', border: '1px solid rgba(155, 89, 182, 0.4)' }}>
                                  🎁 Decant: {c.decant_entregado}
                                </div>
                              )}
                              <button
                                type="button"
                                className="btn-outline-gold"
                                onClick={() => {
                                  const subVal = Number(c.total_pagado) > 0 ? Number(c.total_pagado) : 14000;
                                  printThermalTicket({
                                    tipo: 'corte',
                                    folio: c.id ? `LR-CITA-${String(c.id).padStart(4, '0')}` : 'LR-CITA',
                                    fecha: `${c.fecha} ${c.hora?.substring(0,5) || ''}`,
                                    cliente: historialCRMActivo.nombre,
                                    rut: historialCRMActivo.rut,
                                    telefono: historialCRMActivo.telefono,
                                    barbero: c.barbero,
                                    items: [
                                      {
                                        nombre: c.servicios || 'Corte de Cabello / Barbería',
                                        cantidad: 1,
                                        precio: subVal,
                                        subtotal: subVal
                                      }
                                    ],
                                    subtotal: subVal,
                                    descuento: 0,
                                    total: subVal,
                                    metodoPago: c.metodo_pago || 'Efectivo',
                                    estado: c.estado === 'Completada' ? 'PAGADO' : (c.estado || 'REGISTRADO'),
                                    cortesAcumulados: c.cortes_acumulados
                                  });
                                }}
                                style={{ padding: '3px 8px', fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: '3px', marginTop: '2px' }}
                                title="Reimprimir boleta térmica de este corte"
                              >
                                🖨️ Boleta
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pestana: Premios y Regalos VIP */}
                {historialCRMTab === 'regalos' && (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                      <span style={{ fontSize: '0.82rem', color: '#aaa' }}>
                        Registro de regalos, decants y premios VIP entregados a este cliente:
                      </span>
                      <button
                        onClick={() => {
                          setClientePremio(historialCRMActivo);
                          setPremioModalTipo('decant');
                          setShowPremioModal(true);
                        }}
                        style={{
                          background: 'var(--gold-jewel)',
                          color: '#000',
                          border: 'none',
                          borderRadius: '6px',
                          padding: '6px 12px',
                          fontSize: '0.78rem',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                      >
                        🎁 Dar Regalo Ahora
                      </button>
                    </div>

                    {(!historialData.recompensas || historialData.recompensas.length === 0) ? (
                      <div style={{ textAlign: 'center', padding: '35px', color: '#888', background: 'rgba(255,255,255,0.02)', borderRadius: '10px' }}>
                        <div style={{ fontSize: '2.2rem', marginBottom: '8px' }}>🎁</div>
                        <div style={{ color: '#fff', marginBottom: '4px' }}>No hay registros de regalos entregados aún.</div>
                        <span style={{ fontSize: '0.8rem' }}>Puedes entregarle un regalo ahora usando el botón superior.</span>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {historialData.recompensas.map((r, i) => (
                          <div 
                            key={i} 
                            style={{ 
                              background: 'rgba(155, 89, 182, 0.08)', 
                              border: '1px solid rgba(155, 89, 182, 0.3)', 
                              borderRadius: '10px', 
                              padding: '14px 16px',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '10px'
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                                <span style={{ fontSize: '1.2rem' }}>🎁</span>
                                <strong style={{ color: '#fff', fontSize: '0.98rem' }}>
                                  {r.aroma_decant}
                                </strong>
                              </div>
                              <div style={{ fontSize: '0.78rem', color: '#aaa' }}>
                                🏷️ Modalidad: <span style={{ color: '#bb86fc' }}>{r.tipo || 'Recompensa VIP'}</span>
                              </div>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <div style={{ color: 'var(--gold-jewel)', fontSize: '0.82rem', fontWeight: 'bold' }}>
                                📅 {r.fecha_entrega}
                              </div>
                              <span style={{ fontSize: '0.72rem', background: 'rgba(46,204,113,0.15)', color: '#2ecc71', padding: '2px 8px', borderRadius: '10px', fontWeight: 'bold', display: 'inline-block', marginTop: '3px' }}>
                                ✅ Entregado
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

              </div>

              {/* Footer Fijo con Boton de Cierre */}
              <div style={{ padding: '14px 24px', borderTop: '1px solid rgba(255,255,255,0.1)', background: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'flex-end' }}>
                <button 
                  className="btn-outline-gold" 
                  onClick={() => setHistorialCRMActivo(null)}
                  style={{ padding: '8px 24px', fontWeight: 'bold' }}
                >
                  Cerrar Historial
                </button>
              </div>

            </div>
          </div>
        )}

       {/* Modal Abrir Caja */}
       {showAbrirCaja && (
         <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
           <div style={{ background: '#1a1a1a', padding: isMobile ? '20px' : '30px', borderRadius: '12px', width: '100%', maxWidth: '400px', border: '1px solid var(--gold-jewel)' }}>
             <h3 style={{ margin: '0 0 20px 0', color: 'var(--gold-jewel)' }}>Abrir Caja del Día</h3>
             <form onSubmit={handleAbrirCaja}>
               <div style={{ marginBottom: '20px' }}>
                 <label style={{ display: 'block', marginBottom: '5px' }}>Efectivo Inicial en Caja ($)</label>
                 <input type="number" className="input-field" autoFocus required min="0" value={efectivoInicialForm} onChange={e => setEfectivoInicialForm(e.target.value)} placeholder="Ej: 20000" />
               </div>
               <div style={{ display: 'flex', gap: '15px' }}>
                 <button type="submit" className="btn-primary" style={{ flex: 1 }}>Confirmar Apertura</button>
                 <button type="button" className="btn-outline-gold" style={{ flex: 1 }} onClick={() => setShowAbrirCaja(false)}>Cancelar</button>
               </div>
             </form>
           </div>
         </div>
       )}

       {/* Modal Cerrar Caja */}
       {showCerrarCaja && datosCaja && (
         <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
           <div style={{ background: '#1a1a1a', padding: isMobile ? '20px' : '30px', borderRadius: '12px', width: '100%', maxWidth: '450px', border: '1px solid #e74c3c' }}>
             <h3 style={{ margin: '0 0 20px 0', color: '#e74c3c' }}>Cerrar Caja (Arqueo)</h3>
             <p style={{ color: '#aaa', fontSize: '0.9rem', marginBottom: '20px' }}>Verifica los totales antes de cerrar definitivamente la jornada.</p>
             
             <div style={{ marginBottom: '20px', padding: '15px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px' }}>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
                 <span>Efectivo Inicial (Fondo):</span>
                 <strong style={{ color: '#fff' }}>${Number(datosCaja.efectivo_inicial || 0).toLocaleString('es-CL')}</strong>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
                 <span>Ventas Efectivo:</span>
                 <strong style={{ color: '#fff' }}>${Number(datosCaja.ingresos?.Efectivo || 0).toLocaleString('es-CL')}</strong>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
                 <span>Ventas Transferencia:</span>
                 <strong style={{ color: '#fff' }}>${Number(datosCaja.ingresos?.Transferencia || 0).toLocaleString('es-CL')}</strong>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
                 <span>Ventas Tarjeta / Otro:</span>
                 <strong style={{ color: '#fff' }}>${Number((datosCaja.ingresos?.Tarjeta || 0) + (datosCaja.ingresos?.Otro || 0)).toLocaleString('es-CL')}</strong>
               </div>
               <hr style={{ border: 'none', borderTop: '1px solid #444', margin: '15px 0' }} />
               <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.2rem', marginBottom: '10px' }}>
                 <span>Total Ventas Hoy:</span>
                 <strong style={{ color: 'var(--gold-jewel)' }}>${Number(datosCaja.ingresos?.Total || 0).toLocaleString('es-CL')}</strong>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.2rem' }}>
                 <span>Efectivo Esperado en Caja:</span>
                 <strong style={{ color: 'var(--green-emerald-light)' }}>${Number(Number(datosCaja.efectivo_inicial || 0) + Number(datosCaja.ingresos?.Efectivo || 0)).toLocaleString('es-CL')}</strong>
               </div>
             </div>

             <div style={{ display: 'flex', gap: '15px' }}>
               <button className="btn-primary" style={{ flex: 1, background: '#e74c3c' }} onClick={handleCerrarCaja}>Confirmar Cierre</button>
               <button className="btn-outline-gold" style={{ flex: 1 }} onClick={() => setShowCerrarCaja(false)}>Volver</button>
             </div>
           </div>
         </div>
       )}

       {/* Toast Notification */}
       {toast && (
         <div style={{
           position: 'fixed',
           bottom: '30px',
           right: '30px',
           background: toast.type === 'success' ? '#2ecc71' : '#e74c3c',
           color: '#fff',
           padding: '15px 25px',
             gap: '10px',
           fontWeight: 'bold',
           animation: 'fadeIn 0.3s ease-out'
         }}>
           {toast.type === 'success' ? '✅' : '❌'} {toast.message}
         </div>
       )}

       {/* Modal Entregar Premio VIP / Regalo Rápido */}
        {showPremioModal && clientePremio && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1400, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', padding: '28px', borderRadius: '16px', width: '100%', maxWidth: '480px', border: '2px solid var(--gold-jewel)', boxShadow: '0 15px 40px rgba(0,0,0,0.9)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '12px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.8rem' }}>🎁</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.2rem' }}>Entregar Regalo / Premio</h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Fidelización y Atención VIP</span>
                  </div>
                </div>
                <button 
                  onClick={() => { setShowPremioModal(false); setClientePremio(null); }} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.5rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              {/* Ficha Cliente */}
              <div style={{ background: 'rgba(212, 175, 55, 0.08)', borderRadius: '10px', padding: '12px 16px', border: '1px solid rgba(212, 175, 55, 0.25)', marginBottom: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ color: '#aaa', fontSize: '0.85rem' }}>Cliente:</span>
                  <strong style={{ color: '#fff' }}>👤 {clientePremio.nombre}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#aaa', fontSize: '0.85rem' }}>Cortes acumulados:</span>
                  <span style={{ color: 'var(--gold-jewel)', fontWeight: 'bold', fontSize: '0.85rem' }}>
                    {clientePremio.cortes_acumulados || 0} cortes (Meta: cada {metaCortesPremio})
                  </span>
                </div>
              </div>

              <form onSubmit={handleEntregarPremio} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                {/* Selector de Tipo de Regalo (3 Pestañas Claras) */}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setPremioModalTipo('decant')}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: '8px',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      background: premioModalTipo === 'decant' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                      color: premioModalTipo === 'decant' ? '#000' : '#ccc',
                      border: '1px solid ' + (premioModalTipo === 'decant' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)')
                    }}
                  >
                    💎 Decants VIP
                  </button>
                  <button
                    type="button"
                    onClick={() => setPremioModalTipo('producto')}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: '8px',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      background: premioModalTipo === 'producto' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                      color: premioModalTipo === 'producto' ? '#000' : '#ccc',
                      border: '1px solid ' + (premioModalTipo === 'producto' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)')
                    }}
                  >
                    📦 De Bodega
                  </button>
                  <button
                    type="button"
                    onClick={() => setPremioModalTipo('personalizado')}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: '8px',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      background: premioModalTipo === 'personalizado' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.06)',
                      color: premioModalTipo === 'personalizado' ? '#000' : '#ccc',
                      border: '1px solid ' + (premioModalTipo === 'personalizado' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)')
                    }}
                  >
                    ✨ Personalizado
                  </button>
                </div>

                {premioModalTipo === 'decant' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '8px' }}>
                      Selecciona el Decant de 10ml entregado:
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: '10px' }}>
                      {[
                        'Decant Creed Aventus 10ml',
                        'Decant Tom Ford Oud Wood 10ml',
                        'Decant Dior Sauvage Elixir 10ml',
                        'Decant Bleu de Chanel 10ml',
                        'Decant Jean Paul Gaultier 10ml',
                        'Decant VIP de Cortesía 10ml'
                      ].map((decName) => {
                        const isSelected = premioDecantRapido === decName;
                        return (
                          <button
                            key={decName}
                            type="button"
                            onClick={() => setPremioDecantRapido(decName)}
                            style={{
                              padding: '10px 8px',
                              borderRadius: '8px',
                              fontSize: '0.78rem',
                              fontWeight: 'bold',
                              textAlign: 'left',
                              cursor: 'pointer',
                              background: isSelected ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.04)',
                              color: isSelected ? 'var(--gold-jewel)' : '#ccc',
                              border: isSelected ? '2px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.1)',
                              transition: 'all 0.15s'
                            }}
                          >
                            💎 {decName.replace('Decant ', '')}
                          </button>
                        );
                      })}
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--gold-jewel)', display: 'block' }}>
                      ✅ Seleccionado: <strong>{premioDecantRapido}</strong>
                    </span>
                  </div>
                )}

                {premioModalTipo === 'producto' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '5px' }}>
                      Seleccionar Producto de Regalo (Bodega / Inventario):
                    </label>
                    <select 
                      className="input-field" 
                      style={{ margin: 0 }}
                      value={premioProductoId}
                      onChange={e => setPremioProductoId(e.target.value)}
                    >
                      <option value="">-- Seleccionar Producto de Bodega --</option>
                      {productos.map(p => (
                        <option key={p.id} value={p.id} style={{ color: '#000' }}>
                          {p.nombre} (Stock: {p.stock} unid. | ${Number(p.precio).toLocaleString('es-CL')})
                        </option>
                      ))}
                    </select>
                    <span style={{ fontSize: '0.72rem', color: '#888', marginTop: '4px', display: 'block' }}>
                      Se descontará automáticamente 1 unidad del stock de bodega si hay unidades disponibles.
                    </span>
                  </div>
                )}

                {premioModalTipo === 'personalizado' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '5px' }}>
                      Nombre o Detalle del Regalo:
                    </label>
                    <input 
                      type="text" 
                      className="input-field" 
                      style={{ margin: 0 }}
                      placeholder="Ej: Decant Tom Ford 10ml, Limpieza Facial de Cortesía..."
                      value={premioPersonalizadoTexto}
                      onChange={e => setPremioPersonalizadoTexto(e.target.value)}
                    />
                    <span style={{ fontSize: '0.72rem', color: '#888', marginTop: '4px', display: 'block' }}>
                      Quedará registrado permanentemente en el historial VIP del cliente.
                    </span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                  <button 
                    type="submit" 
                    className="btn-primary" 
                    disabled={isSubmittingPremio}
                    style={{ 
                      flex: 2, 
                      padding: '12px', 
                      fontWeight: 'bold',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      opacity: isSubmittingPremio ? 0.7 : 1,
                      cursor: isSubmittingPremio ? 'not-allowed' : 'pointer'
                    }}
                  >
                    {isSubmittingPremio ? '⏳ Registrando entrega...' : '🎁 Confirmar y Entregar Regalo'}
                  </button>
                  <button 
                    type="button" 
                    className="btn-outline-gold" 
                    style={{ flex: 1, padding: '12px' }} 
                    onClick={() => { setShowPremioModal(false); setClientePremio(null); }}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Detalle de Ticket / Boleta */}
       {ticketDetalleModal && (
         <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1200, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
           <div style={{ background: '#181818', borderRadius: '14px', width: '100%', maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '24px', boxShadow: '0 15px 40px rgba(0,0,0,0.9)' }}>
             
             <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '12px', marginBottom: '16px' }}>
               <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                 <img src="/Logo_romana_dorado.png" alt="La Romana" style={{ height: '36px', objectFit: 'contain' }} />
                 <div>
                   <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.15rem' }}>
                     Comprobante / Boleta {ticketDetalleModal.folio || `LR-${String(ticketDetalleModal.id).padStart(4, '0')}`}
                   </h3>
                   <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>La Romana Barber Shop y Accesorios / Perfumería</span>
                 </div>
               </div>
               <button 
                 onClick={() => setTicketDetalleModal(null)} 
                 style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.5rem', cursor: 'pointer' }}
               >
                 ×
               </button>
             </div>

             {/* Info General */}
             <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: '10px', padding: '14px', marginBottom: '16px', fontSize: '0.85rem', lineHeight: '1.6' }}>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                 <span style={{ color: 'var(--text-secondary)' }}>Fecha y Hora:</span>
                 <strong>{new Date(ticketDetalleModal.fecha_creacion).toLocaleString('es-CL')}</strong>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                 <span style={{ color: 'var(--text-secondary)' }}>Estado:</span>
                 <span style={{
                   padding: '2px 8px',
                   borderRadius: '10px',
                   fontSize: '0.75rem',
                   fontWeight: 'bold',
                   background: ticketDetalleModal.estado === 'Pagado' || ticketDetalleModal.estado === 'Entregado' ? 'rgba(39, 174, 96, 0.2)' : 'rgba(212, 175, 55, 0.2)',
                   color: ticketDetalleModal.estado === 'Pagado' || ticketDetalleModal.estado === 'Entregado' ? 'var(--green-emerald-light)' : 'var(--gold-jewel)',
                   border: '1px solid currentColor'
                 }}>
                   {ticketDetalleModal.estado}
                 </span>
               </div>
               <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                 <span style={{ color: 'var(--text-secondary)' }}>Cliente:</span>
                 <strong style={{ color: '#fff' }}>{ticketDetalleModal.cliente}</strong>
               </div>
               {ticketDetalleModal.barbero && (
                 <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                   <span style={{ color: 'var(--text-secondary)' }}>Atendido por:</span>
                   <strong style={{ color: 'var(--gold-jewel)' }}>{ticketDetalleModal.barbero}</strong>
                 </div>
               )}
               {ticketDetalleModal.cliente_telefono && (
                 <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                   <span style={{ color: 'var(--text-secondary)' }}>WhatsApp / Teléfono:</span>
                   <span>{ticketDetalleModal.cliente_telefono}</span>
                 </div>
               )}
               {ticketDetalleModal.cliente_email && (
                 <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                   <span style={{ color: 'var(--text-secondary)' }}>Email:</span>
                   <span>{ticketDetalleModal.cliente_email}</span>
                 </div>
               )}
             </div>

             {/* Detalle de Productos */}
             <div style={{ marginBottom: '16px' }}>
               <h4 style={{ color: 'var(--gold-jewel)', margin: '0 0 10px 0', fontSize: '0.9rem' }}>
                 📦 Artículos de la Orden
               </h4>
               <div style={{ background: 'rgba(0,0,0,0.3)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                 <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                   <thead>
                     <tr style={{ background: 'rgba(255,255,255,0.05)', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                       <th style={{ padding: '8px 10px', textAlign: 'left', color: 'var(--text-secondary)' }}>Producto</th>
                       <th translate="no" style={{ padding: '8px 10px', textAlign: 'center', color: 'var(--text-secondary)' }}>Cant.</th>
                       <th style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--text-secondary)' }}>P. Unit</th>
                       <th style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--text-secondary)' }}>Subtotal</th>
                     </tr>
                   </thead>
                   <tbody>
                     {(ticketDetalleModal.detalles || []).map((det, idx) => {
                       const detImgs = resolveDetalleImages(det, productos);
                       const thumbUrl = detImgs.length > 0 ? resolveImageUrl(detImgs[0]) : '';
                       return (
                         <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                           <td style={{ padding: '9px 10px', fontWeight: '500' }}>
                             <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                               {thumbUrl ? (
                                 <div
                                   onClick={() => setPreviewGaleriaAdmin({ images: detImgs, index: 0, title: det.producto })}
                                   style={{ position: 'relative', width: '52px', height: '52px', borderRadius: '8px', overflow: 'hidden', border: '1.5px solid rgba(212,175,55,0.65)', cursor: 'zoom-in', flexShrink: 0, background: '#111' }}
                                   title="Toca para ver la foto del artículo en grande"
                                 >
                                   <img
                                     src={thumbUrl}
                                     alt={det.producto}
                                     style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                     onError={e => {
                                       e.currentTarget.style.display = 'none';
                                       if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = 'flex';
                                     }}
                                   />
                                   <span style={{ display: 'none', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem' }}>🛍️</span>
                                   {detImgs.length > 1 && (
                                     <span style={{ position: 'absolute', bottom: '2px', right: '2px', background: 'rgba(0,0,0,0.8)', color: 'var(--gold-jewel)', fontSize: '0.62rem', fontWeight: 'bold', padding: '1px 4px', borderRadius: '4px' }}>
                                       +{detImgs.length - 1}
                                     </span>
                                   )}
                                 </div>
                               ) : (
                                 <div style={{ width: '52px', height: '52px', borderRadius: '8px', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.25rem', flexShrink: 0 }}>
                                   🛍️
                                 </div>
                               )}
                               <div style={{ minWidth: 0 }}>
                                 <div style={{ color: '#fff', fontWeight: '600', lineHeight: '1.25' }}>{det.producto}</div>
                                 {thumbUrl && (
                                   <button
                                     type="button"
                                     onClick={() => setPreviewGaleriaAdmin({ images: detImgs, index: 0, title: det.producto })}
                                     style={{ background: 'none', border: 'none', padding: 0, marginTop: '3px', color: 'var(--gold-jewel)', fontSize: '0.7rem', cursor: 'pointer', textDecoration: 'underline' }}
                                   >
                                     🔍 Ver foto{detImgs.length > 1 ? `s (${detImgs.length})` : ''}
                                   </button>
                                 )}
                               </div>
                             </div>
                           </td>
                           <td style={{ padding: '8px 10px', textAlign: 'center' }}>{det.cantidad}</td>
                           <td style={{ padding: '8px 10px', textAlign: 'right' }}>${Number(det.precio_unitario).toLocaleString('es-CL')}</td>
                           <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>
                             ${(Number(det.precio_unitario) * Number(det.cantidad)).toLocaleString('es-CL')}
                           </td>
                         </tr>
                       );
                     })}
                   </tbody>
                 </table>
               </div>
             </div>

             {/* Total */}
             <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', background: 'rgba(212, 175, 55, 0.12)', border: '1px solid var(--gold-jewel)', borderRadius: '10px', marginBottom: '18px' }}>
               <span style={{ fontSize: '1rem', fontWeight: 'bold' }}>TOTAL A PAGAR:</span>
               <span style={{ fontSize: '1.3rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>
                 ${Number(ticketDetalleModal.total).toLocaleString('es-CL')}
               </span>
             </div>

             {/* Selector de Estado Rápido en Modal de Boleta */}
             <div style={{ background: 'rgba(0,0,0,0.4)', borderRadius: '10px', padding: '12px 14px', border: '1px solid rgba(255,255,255,0.08)', marginBottom: '16px' }}>
               <div style={{ fontSize: '0.78rem', color: 'var(--gold-jewel)', marginBottom: '8px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                 ⚡ Cambiar Estado del Ticket:
               </div>
               <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                 <button 
                   type="button"
                   onClick={() => cambiarEstadoPedido(ticketDetalleModal.id, 'Pagado')}
                   style={{
                     padding: '8px 10px',
                     borderRadius: '6px',
                     border: ticketDetalleModal.estado === 'Pagado' ? '2px solid #2ecc71' : '1px solid rgba(46,204,113,0.3)',
                     background: ticketDetalleModal.estado === 'Pagado' ? 'rgba(46,204,113,0.3)' : 'rgba(0,0,0,0.3)',
                     color: '#2ecc71',
                     fontWeight: 'bold',
                     fontSize: '0.8rem',
                     cursor: 'pointer',
                     transition: 'all 0.15s ease'
                   }}
                 >
                   🟢 Marcar Pagado
                 </button>
                 <button 
                   type="button"
                   onClick={() => cambiarEstadoPedido(ticketDetalleModal.id, 'Entregado')}
                   style={{
                     padding: '8px 10px',
                     borderRadius: '6px',
                     border: ticketDetalleModal.estado === 'Entregado' ? '2px solid var(--gold-jewel)' : '1px solid rgba(212,175,55,0.3)',
                     background: ticketDetalleModal.estado === 'Entregado' ? 'rgba(212,175,55,0.3)' : 'rgba(0,0,0,0.3)',
                     color: 'var(--gold-jewel)',
                     fontWeight: 'bold',
                     fontSize: '0.8rem',
                     cursor: 'pointer',
                     transition: 'all 0.15s ease'
                   }}
                 >
                   ✨ Entregado
                 </button>
                 <button 
                   type="button"
                   onClick={() => cambiarEstadoPedido(ticketDetalleModal.id, 'Preparando')}
                   style={{
                     padding: '8px 10px',
                     borderRadius: '6px',
                     border: ticketDetalleModal.estado === 'Preparando' ? '2px solid #3498db' : '1px solid rgba(52,152,219,0.3)',
                     background: ticketDetalleModal.estado === 'Preparando' ? 'rgba(52,152,219,0.3)' : 'rgba(0,0,0,0.3)',
                     color: '#3498db',
                     fontWeight: 'bold',
                     fontSize: '0.8rem',
                     cursor: 'pointer',
                     transition: 'all 0.15s ease'
                   }}
                 >
                   🔵 Preparando
                 </button>
                 <button 
                   type="button"
                   onClick={() => cambiarEstadoPedido(ticketDetalleModal.id, 'Cancelado')}
                   style={{
                     padding: '8px 10px',
                     borderRadius: '6px',
                     border: ticketDetalleModal.estado === 'Cancelado' ? '2px solid #e74c3c' : '1px solid rgba(231,76,60,0.3)',
                     background: ticketDetalleModal.estado === 'Cancelado' ? 'rgba(231,76,60,0.3)' : 'rgba(0,0,0,0.3)',
                     color: '#e74c3c',
                     fontWeight: 'bold',
                     fontSize: '0.8rem',
                     cursor: 'pointer',
                     transition: 'all 0.15s ease'
                   }}
                 >
                   🔴 Cancelar
                 </button>
               </div>
             </div>

             {/* Acciones */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    printThermalTicket({
                      tipo: 'producto',
                      folio: `LR-${String(ticketDetalleModal.id).padStart(4, '0')}`,
                      fecha: ticketDetalleModal.fecha_creacion,
                      cliente: ticketDetalleModal.cliente || 'Cliente Tienda',
                      rut: ticketDetalleModal.cliente_rut,
                      telefono: ticketDetalleModal.cliente_telefono,
                      items: (ticketDetalleModal.detalles || []).map(d => ({
                        nombre: d.producto || 'Producto',
                        cantidad: Number(d.cantidad) || 1,
                        precio: Number(d.precio_unitario) || 0,
                        subtotal: (Number(d.precio_unitario) || 0) * (Number(d.cantidad) || 1)
                      })),
                      subtotal: Number(ticketDetalleModal.total) || 0,
                      descuento: 0,
                      total: Number(ticketDetalleModal.total) || 0,
                      metodoPago: ticketDetalleModal.metodo_pago || 'Tienda / Local',
                      estado: ticketDetalleModal.estado || 'Pagado'
                    });
                  }}
                  style={{
                    padding: '11px',
                    background: 'rgba(212, 175, 55, 0.15)',
                    border: '1px solid var(--gold-jewel)',
                    color: 'var(--gold-jewel)',
                    borderRadius: '8px',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    fontSize: '0.9rem'
                  }}
                >
                  🖨️ Imprimir Boleta / Ticket Térmico (POS-80)
                </button>

                {ticketDetalleModal.cliente_telefono && (
                  <a 
                    href={`https://wa.me/${ticketDetalleModal.cliente_telefono.replace(/\D/g, '')}?text=${encodeURIComponent(
                      `Hola ${ticketDetalleModal.cliente}! Te contactamos de La Romana Barber Shop por tu ticket LR-${String(ticketDetalleModal.id).padStart(4, '0')} con un total de ${Number(ticketDetalleModal.total).toLocaleString('es-CL')}. Tu pedido se encuentra en estado: ${ticketDetalleModal.estado}.`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-primary"
                    style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '10px' }}
                  >
                    💬 Contactar por WhatsApp
                  </a>
                )}
                
                <button
                  type="button"
                  onClick={() => handleEliminarVentaCaja({
                    id: ticketDetalleModal.id,
                    tipo: ticketDetalleModal.tipo || 'producto',
                    folio: ticketDetalleModal.folio || `LR-${String(ticketDetalleModal.id).padStart(4, '0')}`,
                    cliente: ticketDetalleModal.cliente || 'Cliente'
                  })}
                  style={{
                    width: '100%',
                    padding: '10px',
                    background: 'rgba(231, 76, 60, 0.15)',
                    border: '1px solid #e74c3c',
                    color: '#e74c3c',
                    borderRadius: '8px',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    fontSize: '0.88rem'
                  }}
                  title="Eliminar este ticket permanentemente y reintegrar productos al stock"
                >
                  🗑️ Eliminar Venta y Devolver Productos a Inventario
                </button>

                <button 
                  type="button"
                  onClick={() => setTicketDetalleModal(null)} 
                  className="btn-outline-gold" 
                  style={{ width: '100%', padding: '10px' }}
                >
                  Cerrar Comprobante
                </button>
              </div>
           </div>
         </div>
       )}

        {/* Modal Detalle Día a Día de Barbero */}
        {barberoDetalleModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1200, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '16px', width: '100%', maxWidth: '900px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '25px', boxShadow: '0 20px 50px rgba(0,0,0,0.95)' }}>
              
              {/* Header Modal */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '15px', marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <span style={{ fontSize: '2rem' }}>💈</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.25rem' }}>
                      Liquidación Detallada: {barberoDetalleModal.barbero_nombre}
                    </h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
                      Período: {liquidacionData?.rango?.inicio || liqFechaInicio} al {liquidacionData?.rango?.fin || liqFechaFin}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button 
                    type="button"
                    className="btn-outline-gold" 
                    onClick={() => {
                      printLiquidacionTicket({
                        barberoNombre: barberoDetalleModal.barbero_nombre,
                        periodoInicio: liquidacionData?.rango?.inicio || liqFechaInicio,
                        periodoFin: liquidacionData?.rango?.fin || liqFechaFin,
                        fechaPago: barberoDetalleModal.pago_info ? barberoDetalleModal.pago_info.fecha_pago : new Date().toISOString().split('T')[0],
                        totalCortes: barberoDetalleModal.total_cortes || 0,
                        diasTrabajados: barberoDetalleModal.dias_trabajados || (barberoDetalleModal.detalle_dias?.length || 0),
                        totalBruto: Number(barberoDetalleModal.total_bruto || 0),
                        comisionMonto: barberoDetalleModal.pago_info ? Number(barberoDetalleModal.pago_info.monto) : Number(barberoDetalleModal.total_comision_barbero || 0),
                        gananciaTienda: Number(barberoDetalleModal.total_ganancia_tienda || 0),
                        metodoPago: barberoDetalleModal.pago_info ? barberoDetalleModal.pago_info.metodo_pago : 'Transferencia',
                        numeroComprobante: barberoDetalleModal.pago_info?.numero_comprobante || '',
                        notas: barberoDetalleModal.pago_info?.notas || '',
                        detalleDias: barberoDetalleModal.detalle_dias || []
                      });
                    }}
                    style={{ padding: '7px 14px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}
                    title="Imprimir comprobante y desglose térmico (POS-80)"
                  >
                    🖨️ Imprimir Liquidación
                  </button>

                  {barberoDetalleModal.pago_info ? (
                    <button 
                      type="button"
                      className="btn-primary" 
                      onClick={() => abrirModalPago(barberoDetalleModal)}
                      style={{ padding: '7px 14px', fontSize: '0.82rem', background: '#27ae60', borderColor: '#27ae60' }}
                    >
                      ✏️ Editar Pago Registrado
                    </button>
                  ) : (
                    <button 
                      type="button"
                      className="btn-primary" 
                      onClick={() => abrirModalPago(barberoDetalleModal)}
                      style={{ padding: '7px 14px', fontSize: '0.82rem' }}
                    >
                      💰 Pagar a este Barbero (${Number(barberoDetalleModal.total_comision_barbero || 0).toLocaleString('es-CL')})
                    </button>
                  )}

                  <button 
                    type="button"
                    onClick={() => setBarberoDetalleModal(null)} 
                    style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* Resumen KPIs del Barbero */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '20px' }}>
                <div className="stat-card-badge">
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Cortes Totales</span>
                  <strong style={{ fontSize: '1.15rem', color: '#fff' }}>✂️ {barberoDetalleModal.total_cortes || 0}</strong>
                </div>
                <div className="stat-card-badge">
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Días Trabajados</span>
                  <strong style={{ fontSize: '1.15rem', color: '#fff' }}>📅 {barberoDetalleModal.dias_trabajados || 0}</strong>
                </div>
                <div className="stat-card-badge">
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Total Bruto</span>
                  <strong style={{ fontSize: '1.15rem', color: 'var(--gold-jewel)' }}>${Number(barberoDetalleModal.total_bruto || 0).toLocaleString('es-CL')}</strong>
                </div>
                <div className="stat-card-badge" style={{ borderLeft: '3px solid #2ecc71' }}>
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Comisión Barbero</span>
                  <strong style={{ fontSize: '1.15rem', color: '#2ecc71' }}>${Number(barberoDetalleModal.total_comision_barbero || 0).toLocaleString('es-CL')}</strong>
                </div>
                <div className="stat-card-badge" style={{ borderLeft: '3px solid var(--gold-jewel)' }}>
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Ganancia Tienda</span>
                  <strong style={{ fontSize: '1.15rem', color: 'var(--gold-jewel)' }}>${Number(barberoDetalleModal.total_ganancia_tienda || 0).toLocaleString('es-CL')}</strong>
                </div>
                <div className="stat-card-badge">
                  <span style={{ fontSize: '0.72rem', color: '#aaa' }}>Estado de Pago</span>
                  <strong style={{ fontSize: '0.9rem', color: barberoDetalleModal.pago_info ? '#2ecc71' : '#f1c40f' }}>
                    {barberoDetalleModal.pago_info ? '🟢 Pagado' : '🟡 Pendiente'}
                  </strong>
                </div>
              </div>

              {/* Tabla de Desglose Día por Día */}
              <div style={{ marginBottom: '22px' }}>
                <h4 style={{ color: 'var(--gold-jewel)', margin: '0 0 10px 0', fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  📅 Desglose Diario de Producción y Comisiones
                </h4>
                <div style={{ background: 'rgba(0,0,0,0.35)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)', overflowX: 'auto' }}>
                  <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: 'rgba(255,255,255,0.05)', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                        <th style={tableHeaderStyle}>Fecha</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Cortes</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'right' }}>Total Facturado ($)</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'right', color: '#2ecc71' }}>Comisión Barbero ($)</th>
                        <th style={{ ...tableHeaderStyle, textAlign: 'right', color: 'var(--gold-jewel)' }}>Ganancia Salón ($)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(barberoDetalleModal.detalle_dias || []).map((d, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', background: idx % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'transparent' }}>
                          <td style={{ ...tableCellStyle, fontWeight: 'bold', color: '#fff' }}>📅 {d.fecha} {d.dia_nombre ? `(${d.dia_nombre})` : ''}</td>
                          <td style={{ ...tableCellStyle, textAlign: 'center', fontWeight: 'bold' }}>{d.cortes_dia ?? d.cortes ?? 0}</td>
                          <td style={{ ...tableCellStyle, textAlign: 'right', fontWeight: 'bold' }}>${Number(d.total_bruto_dia ?? d.bruto ?? 0).toLocaleString('es-CL')}</td>
                          <td style={{ ...tableCellStyle, textAlign: 'right', color: '#2ecc71', fontWeight: 'bold' }}>${Number(d.comision_barbero_dia ?? d.comision_barbero ?? 0).toLocaleString('es-CL')}</td>
                          <td style={{ ...tableCellStyle, textAlign: 'right', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>${Number(d.ganancia_tienda_dia ?? d.ganancia_tienda ?? 0).toLocaleString('es-CL')}</td>
                        </tr>
                      ))}
                      {(barberoDetalleModal.detalle_dias || []).length === 0 && (
                        <tr>
                          <td colSpan="5" style={{ ...tableCellStyle, textAlign: 'center', padding: '20px', color: '#888' }}>
                            No hay cortes registrados en este período para este barbero.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Tabla de Citas / Cortes Individuales */}
              {Array.isArray(barberoDetalleModal.citas) && barberoDetalleModal.citas.length > 0 && (
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ color: '#ccc', margin: '0 0 10px 0', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    ✂️ Detalle de Citas Atendidas ({barberoDetalleModal.citas.length} servicios)
                  </h4>
                  <div style={{ background: 'rgba(0,0,0,0.25)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', maxHeight: '220px', overflowY: 'auto' }}>
                    <table style={{ width: '100%', fontSize: '0.78rem', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'rgba(255,255,255,0.04)', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                          <th style={tableHeaderStyle}>Hora / Fecha</th>
                          <th style={tableHeaderStyle}>Cliente</th>
                          <th style={tableHeaderStyle}>Servicio</th>
                          <th style={{ ...tableHeaderStyle, textAlign: 'right' }}>Monto Cobrado</th>
                          <th style={{ ...tableHeaderStyle, textAlign: 'right', color: '#2ecc71' }}>Comisión</th>
                          <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Método</th>
                        </tr>
                      </thead>
                      <tbody>
                        {barberoDetalleModal.citas.map((c, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                            <td style={tableCellStyle}>{c.fecha} {c.hora ? c.hora.slice(0, 5) : ''}</td>
                            <td style={{ ...tableCellStyle, color: '#fff', fontWeight: 'bold' }}>{c.cliente_nombre || c.cliente || 'Cliente'}</td>
                            <td style={tableCellStyle}>{c.servicio_nombre || c.servicios_nombres || 'Corte'}</td>
                            <td style={{ ...tableCellStyle, textAlign: 'right' }}>${Number(c.total_neto || c.total_pagado || c.subtotal || 0).toLocaleString('es-CL')}</td>
                            <td style={{ ...tableCellStyle, textAlign: 'right', color: '#2ecc71', fontWeight: 'bold' }}>${Number(c.comision_barbero || 0).toLocaleString('es-CL')}</td>
                            <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                              <span style={{ fontSize: '0.72rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(255,255,255,0.08)' }}>
                                {c.metodo_pago || 'Efectivo'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Footer Acciones */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '20px', flexWrap: 'wrap', gap: '10px' }}>
                <button 
                  type="button" 
                  className="btn-primary"
                  onClick={() => abrirModalPago(barberoDetalleModal)}
                  style={{ padding: '10px 22px', fontWeight: 'bold', fontSize: '0.9rem' }}
                >
                  {barberoDetalleModal.pago_info ? '✏️ Modificar Pago Registrado' : `💰 Registrar Pago a ${barberoDetalleModal.barbero_nombre}`}
                </button>

                <button 
                  type="button" 
                  className="btn-outline-gold" 
                  onClick={() => setBarberoDetalleModal(null)} 
                  style={{ padding: '10px 22px' }}
                >
                  Cerrar
                </button>
              </div>

            </div>
          </div>
        )}

        {/* Modal Registrar / Modificar Pago de Liquidación a Barbero */}
        {pagoModalData && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1300, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '16px', width: '100%', maxWidth: '540px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '26px', boxShadow: '0 20px 50px rgba(0,0,0,0.95)' }}>
              
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '14px', marginBottom: '18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.8rem' }}>{pagoModalData.es_edicion ? '✏️' : '💰'}</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.2rem' }}>
                      {pagoModalData.es_edicion ? 'Modificar Registro de Pago' : 'Registrar Pago de Liquidación'}
                    </h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
                      {pagoModalData.es_edicion ? 'Actualizar detalles del pago registrado' : 'Marcar comisión como pagada y registrar comprobante'}
                    </span>
                  </div>
                </div>
                <button 
                  type="button"
                  onClick={() => setPagoModalData(null)} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              {/* Ficha Resumen del Barbero y Período */}
              <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid rgba(212, 175, 55, 0.3)', borderRadius: '10px', padding: '14px', marginBottom: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '0.85rem', color: '#ccc' }}>💈 Barbero:</span>
                  <strong style={{ color: '#fff', fontSize: '1rem' }}>{pagoModalData.barbero_nombre}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '0.85rem', color: '#ccc' }}>📅 Período:</span>
                  <strong style={{ color: 'var(--gold-jewel)', fontSize: '0.9rem' }}>{pagoModalData.periodo_inicio} al {pagoModalData.periodo_fin}</strong>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '8px', marginTop: '6px' }}>
                  <div>
                    <span style={{ fontSize: '0.75rem', color: '#aaa', display: 'block' }}>Cortes Realizados:</span>
                    <strong style={{ color: '#fff', fontSize: '0.9rem' }}>✂️ {pagoModalData.total_cortes || 0} cortes</strong>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ fontSize: '0.75rem', color: '#aaa', display: 'block' }}>Comisión Calculada:</span>
                    <strong style={{ color: '#2ecc71', fontSize: '0.95rem' }}>${Number(pagoModalData.comision_calculada || 0).toLocaleString('es-CL')}</strong>
                  </div>
                </div>
              </div>

              <form onSubmit={handleGuardarPago} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                
                {/* Monto a Pagar */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label style={{ fontSize: '0.82rem', color: 'var(--gold-jewel)', fontWeight: 'bold' }}>
                      Monto a Transferir / Pagar ($ CLP) *
                    </label>
                    {Number(pagoModalData.monto) !== Number(pagoModalData.comision_calculada) && (
                      <button 
                        type="button" 
                        onClick={() => setPagoModalData({ ...pagoModalData, monto: Number(pagoModalData.comision_calculada) })}
                        style={{ background: 'transparent', border: 'none', color: '#3498db', fontSize: '0.75rem', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        Restablecer a ${Number(pagoModalData.comision_calculada).toLocaleString('es-CL')}
                      </button>
                    )}
                  </div>
                  <input 
                    type="number" 
                    required 
                    min="0" 
                    step="100" 
                    className="input-field" 
                    style={{ margin: 0, fontSize: '1.1rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}
                    value={pagoModalData.monto !== undefined && pagoModalData.monto !== null ? pagoModalData.monto : ''} 
                    onChange={e => setPagoModalData({ ...pagoModalData, monto: Number(e.target.value) || 0 })} 
                  />
                </div>

                {/* Fecha y Método */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px', fontWeight: 'bold' }}>
                      Fecha de Pago *
                    </label>
                    <input 
                      type="date" 
                      min="2024-01-01"
                      max="2035-12-31"
                      required 
                      className="input-field" 
                      style={{ margin: 0 }}
                      value={pagoModalData.fecha_pago} 
                      onChange={e => setPagoModalData({ ...pagoModalData, fecha_pago: e.target.value })} 
                      onBlur={e => {
                        const val = e.target.value;
                        if (!isFechaValida(val)) {
                          const safeHoy = isFechaValida(hoyStr) ? hoyStr : formatDateYMD(new Date());
                          setPagoModalData(prev => prev ? ({ ...prev, fecha_pago: safeHoy }) : prev);
                          showToast('⚠️ Fecha de pago ajustada al año actual.', 'error');
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px', fontWeight: 'bold' }}>
                      Método de Pago *
                    </label>
                    <select 
                      className="input-field" 
                      style={{ margin: 0 }}
                      value={pagoModalData.metodo_pago} 
                      onChange={e => setPagoModalData({ ...pagoModalData, metodo_pago: e.target.value })}
                    >
                      <option value="Transferencia" style={{ color: '#000' }}>📱 Transferencia Bancaria</option>
                      <option value="Efectivo" style={{ color: '#000' }}>💵 Efectivo</option>
                      <option value="Cheque" style={{ color: '#000' }}>📄 Cheque</option>
                      <option value="Otro" style={{ color: '#000' }}>🔄 Otro</option>
                    </select>
                  </div>
                </div>

                {/* N° de Comprobante / Transacción */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px', fontWeight: 'bold' }}>
                    N° de Comprobante / Operación de Transferencia:
                  </label>
                  <input 
                    type="text" 
                    placeholder="Ej: Transf. Banco Estado #12345678" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={pagoModalData.numero_comprobante} 
                    onChange={e => setPagoModalData({ ...pagoModalData, numero_comprobante: e.target.value })} 
                  />
                </div>

                {/* Notas / Observaciones */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: '#aaa', marginBottom: '4px', fontWeight: 'bold' }}>
                    Notas u Observaciones (Opcional):
                  </label>
                  <textarea 
                    rows="2" 
                    placeholder="Ej: Descuento por anticipo de insumos, bono especial, etc." 
                    className="input-field" 
                    style={{ margin: 0, resize: 'vertical' }}
                    value={pagoModalData.notas} 
                    onChange={e => setPagoModalData({ ...pagoModalData, notas: e.target.value })} 
                  />
                </div>

                {/* Botones de Acción */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <button 
                      type="button" 
                      className="btn-primary" 
                      disabled={guardandoPago}
                      onClick={(e) => handleGuardarPago(e, true)}
                      style={{ 
                        padding: '12px', 
                        fontWeight: 'bold', 
                        fontSize: '0.9rem',
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        gap: '6px',
                        opacity: guardandoPago ? 0.7 : 1,
                        cursor: guardandoPago ? 'not-allowed' : 'pointer'
                      }}
                      title="Registrar pago en el sistema e imprimir voucher en la máquina térmica"
                    >
                      {guardandoPago ? '⏳ Guardando...' : '🖨️ Pagar e Imprimir'}
                    </button>

                    <button 
                      type="submit" 
                      className="btn-outline-gold" 
                      disabled={guardandoPago}
                      style={{ 
                        padding: '12px', 
                        fontWeight: 'bold', 
                        fontSize: '0.9rem',
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        gap: '6px',
                        opacity: guardandoPago ? 0.7 : 1,
                        cursor: guardandoPago ? 'not-allowed' : 'pointer'
                      }}
                      title="Registrar pago en el sistema sin imprimir ticket"
                    >
                      {guardandoPago ? '⏳ Guardando...' : (pagoModalData.es_edicion ? '💾 Solo Guardar' : '💰 Solo Registrar')}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      printLiquidacionTicket({
                        barberoNombre: pagoModalData.barbero_nombre,
                        periodoInicio: pagoModalData.periodo_inicio,
                        periodoFin: pagoModalData.periodo_fin,
                        fechaPago: pagoModalData.fecha_pago,
                        totalCortes: pagoModalData.total_cortes,
                        diasTrabajados: pagoModalData.dias_trabajados,
                        totalBruto: pagoModalData.total_bruto,
                        comisionMonto: pagoModalData.monto,
                        gananciaTienda: pagoModalData.total_ganancia_tienda,
                        metodoPago: pagoModalData.metodo_pago,
                        numeroComprobante: pagoModalData.numero_comprobante,
                        notas: pagoModalData.notas,
                        detalleDias: pagoModalData.detalle_dias
                      });
                    }}
                    style={{
                      padding: '10px',
                      background: 'rgba(212, 175, 55, 0.12)',
                      border: '1px dashed var(--gold-jewel)',
                      color: 'var(--gold-jewel)',
                      borderRadius: '8px',
                      fontWeight: 'bold',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px'
                    }}
                    title="Imprimir o probar vista del comprobante térmico POS-80"
                  >
                    🖨️ Imprimir / Probar Comprobante Térmico (POS-80)
                  </button>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    {pagoModalData.es_edicion && pagoModalData.pago_id && (
                      <button 
                        type="button" 
                        onClick={() => handleEliminarPago(pagoModalData.pago_id)}
                        style={{ flex: 1, padding: '10px', background: 'rgba(231, 76, 60, 0.15)', border: '1px solid #e74c3c', color: '#e74c3c', borderRadius: '8px', fontSize: '0.85rem', cursor: 'pointer', fontWeight: 'bold' }}
                      >
                        🗑️ Anular Pago
                      </button>
                    )}
                    <button 
                      type="button" 
                      className="btn-outline-gold" 
                      style={{ flex: 1, padding: '10px', color: '#aaa', borderColor: '#555' }} 
                      onClick={() => setPagoModalData(null)}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>

              </form>

            </div>
          </div>
        )}

        {/* Modal Historial Completo de Pagos a Trabajadores */}
        {historialPagosModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1250, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '14px', width: '100%', maxWidth: '900px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '26px', boxShadow: '0 15px 40px rgba(0,0,0,0.9)' }}>
              
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '14px', marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.8rem' }}>📜</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.25rem' }}>
                      Historial de Pagos y Liquidaciones a Trabajadores
                    </h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
                      Registro histórico de todas las comisiones liquidadas y transferidas
                    </span>
                  </div>
                </div>
                <button 
                  onClick={() => setHistorialPagosModal(false)} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.6rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              {/* Filtro por Barbero */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px', background: 'rgba(255,255,255,0.03)', padding: '12px 16px', borderRadius: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <label style={{ fontSize: '0.85rem', color: '#aaa', fontWeight: 'bold' }}>Filtrar Barbero:</label>
                  <select 
                    className="input-field" 
                    style={{ margin: 0, minWidth: '180px' }}
                    value={filtroHistorialBarbero}
                    onChange={e => {
                      setFiltroHistorialBarbero(e.target.value);
                      cargarHistorialPagos(e.target.value);
                    }}
                  >
                    <option value="todos">👥 Todos los Trabajadores</option>
                    {(trabajadores || []).map(b => (
                      <option key={b.id} value={b.id}>{b.nombre}</option>
                    ))}
                  </select>
                </div>

                <div style={{ fontSize: '0.9rem', color: '#fff' }}>
                  Total Pagado Histórico: <strong style={{ color: 'var(--gold-jewel)', fontSize: '1.1rem' }}>
                    ${historialPagosData.reduce((sum, p) => sum + Number(p.monto || 0), 0).toLocaleString('es-CL')}
                  </strong> ({historialPagosData.length} pagos)
                </div>
              </div>

              {/* Tabla de Pagos */}
              <div style={{ background: 'rgba(0,0,0,0.3)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.08)', overflowX: 'auto' }}>
                <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'rgba(255,255,255,0.05)', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                      <th style={tableHeaderStyle}>Fecha Pago</th>
                      <th style={tableHeaderStyle}>Barbero</th>
                      <th style={tableHeaderStyle}>Período Cubierto</th>
                      <th style={{ ...tableHeaderStyle, textAlign: 'right', color: '#2ecc71' }}>Monto Pagado ($)</th>
                      <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Método</th>
                      <th style={tableHeaderStyle}>N° Comprobante</th>
                      <th style={tableHeaderStyle}>Notas</th>
                      <th style={{ ...tableHeaderStyle, textAlign: 'center' }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historialPagosData.map((p, idx) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', background: idx % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'transparent' }}>
                        <td style={{ ...tableCellStyle, fontWeight: 'bold' }}>
                          📅 {p.fecha_pago}
                        </td>
                        <td style={{ ...tableCellStyle, fontWeight: 'bold', color: '#fff' }}>
                          {p.barbero_nombre || 'Barbero'}
                        </td>
                        <td style={tableCellStyle}>{p.periodo_cubierto || '-'}</td>
                        <td style={{ ...tableCellStyle, textAlign: 'right', fontWeight: 'bold', color: '#2ecc71' }}>
                          ${Number(p.monto || 0).toLocaleString('es-CL')}
                        </td>
                        <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                          <span style={{ 
                            padding: '3px 8px', 
                            borderRadius: '4px', 
                            fontSize: '0.75rem', 
                            background: p.metodo_pago === 'Efectivo' ? 'rgba(46, 204, 113, 0.15)' : 'rgba(52, 152, 219, 0.15)',
                            color: p.metodo_pago === 'Efectivo' ? '#2ecc71' : '#3498db'
                          }}>
                            {p.metodo_pago}
                          </span>
                        </td>
                        <td style={tableCellStyle}>{p.numero_comprobante || '-'}</td>
                        <td style={{ ...tableCellStyle, color: '#aaa', fontStyle: 'italic' }}>{p.notas || '-'}</td>
                        <td style={{ ...tableCellStyle, textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '5px', justifyContent: 'center' }}>
                            <button 
                              type="button"
                              onClick={() => {
                                printLiquidacionTicket({
                                  barberoNombre: p.barbero_nombre || 'Barbero',
                                  periodoInicio: p.periodo_cubierto ? (p.periodo_cubierto.split(' al ')[0] || p.periodo_inicio || '') : (p.periodo_inicio || ''),
                                  periodoFin: p.periodo_cubierto ? (p.periodo_cubierto.split(' al ')[1] || p.periodo_fin || '') : (p.periodo_fin || ''),
                                  fechaPago: p.fecha_pago,
                                  totalCortes: p.total_cortes || 0,
                                  diasTrabajados: p.dias_trabajados || 0,
                                  totalBruto: Number(p.total_bruto || 0),
                                  comisionMonto: Number(p.monto || 0),
                                  metodoPago: p.metodo_pago || 'Transferencia',
                                  numeroComprobante: p.numero_comprobante || '',
                                  notas: p.notas || ''
                                });
                              }}
                              style={{ background: 'rgba(212, 175, 55, 0.15)', border: '1px solid var(--gold-jewel)', color: 'var(--gold-jewel)', borderRadius: '4px', padding: '3px 8px', fontSize: '0.72rem', cursor: 'pointer', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                              title="Reimprimir comprobante térmico de este pago"
                            >
                              🖨️ Imprimir
                            </button>
                            <button 
                              onClick={() => handleEliminarPago(p.id)}
                              style={{ background: 'transparent', border: '1px solid #e74c3c', color: '#e74c3c', borderRadius: '4px', padding: '3px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                              title="Eliminar este registro de pago"
                            >
                              🗑️ Anular
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}

                    {historialPagosData.length === 0 && !loadingHistorialPagos && (
                      <tr>
                        <td colSpan="8" style={{ ...tableCellStyle, textAlign: 'center', padding: '30px', color: '#888' }}>
                          No hay registros de pagos para el filtro seleccionado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Botón de Cierre */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
                <button 
                  className="btn-outline-gold" 
                  onClick={() => setHistorialPagosModal(false)}
                  style={{ padding: '8px 24px', fontWeight: 'bold' }}
                >
                  Cerrar Historial
                </button>
              </div>

            </div>
          </div>
        )}

        {/* Modal Crear Nuevo Cliente en CRM */}
        {showNuevoClienteModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1350, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '14px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '28px', boxShadow: '0 15px 40px rgba(0,0,0,0.9)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '14px', marginBottom: '18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.8rem' }}>👤</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.2rem' }}>Registrar Nuevo Cliente</h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Ficha de cliente para CRM y Fidelización</span>
                  </div>
                </div>
                <button 
                  onClick={() => setShowNuevoClienteModal(false)} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.5rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleCrearCliente} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    👤 Nombre y Apellido *
                  </label>
                  <input 
                    type="text" 
                    required 
                    placeholder="Ej: Juan Pérez" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={nuevoClienteForm.nombre} 
                    onChange={e => setNuevoClienteForm({ ...nuevoClienteForm, nombre: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    📱 WhatsApp / Teléfono
                  </label>
                  <input 
                    type="text" 
                    placeholder="+56912345678" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={nuevoClienteForm.telefono} 
                    onChange={e => setNuevoClienteForm({ ...nuevoClienteForm, telefono: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Correo Electrónico (Opcional)
                  </label>
                  <input 
                    type="email" 
                    placeholder="cliente@email.com" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={nuevoClienteForm.email} 
                    onChange={e => setNuevoClienteForm({ ...nuevoClienteForm, email: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Cortes que lleva (Cortes Acumulados) ⭐
                  </label>
                  <input 
                    type="number" 
                    min="0"
                    placeholder="0"
                    className="input-field" 
                    style={{ margin: 0, fontWeight: 'bold', fontSize: '1rem', color: 'var(--gold-jewel)' }}
                    value={nuevoClienteForm.cortes_acumulados === 0 ? '' : nuevoClienteForm.cortes_acumulados} 
                    onChange={e => {
                      const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                      setNuevoClienteForm({ ...nuevoClienteForm, cortes_acumulados: isNaN(val) ? 0 : Math.max(0, val) });
                    }} 
                  />
                  <small style={{ color: '#aaa', fontSize: '0.75rem', marginTop: '3px', display: 'block' }}>
                    Cortes que ya tiene el cliente acumulados para su próximo regalo / decant de fidelización.
                  </small>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Notas Iniciales CRM (Preferencias, estilo de corte...)
                  </label>
                  <textarea 
                    rows="2"
                    placeholder="Ej: Prefiere corte degradado bajo a navaja, toma café..."
                    className="input-field" 
                    style={{ margin: 0, resize: 'vertical' }}
                    value={nuevoClienteForm.notas_crm} 
                    onChange={e => setNuevoClienteForm({ ...nuevoClienteForm, notas_crm: e.target.value })} 
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                  <button 
                    type="submit" 
                    disabled={guardandoCliente}
                    className="btn-primary" 
                    style={{ flex: 2, padding: '12px', fontWeight: 'bold' }}
                  >
                    {guardandoCliente ? '💾 Guardando...' : '💾 Crear Cliente'}
                  </button>
                  <button 
                    type="button" 
                    className="btn-outline-gold" 
                    onClick={() => setShowNuevoClienteModal(false)}
                    style={{ flex: 1, padding: '12px' }}
                  >
                    Cancelar
                  </button>
                </div>
              </form>

            </div>
          </div>
        )}


        {/* Modal Editar Cliente en CRM */}
        {showEditarClienteModal && clienteAEditar && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1350, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#181818', borderRadius: '14px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto', border: '2px solid var(--gold-jewel)', padding: '28px', boxShadow: '0 15px 40px rgba(0,0,0,0.9)' }}>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '14px', marginBottom: '18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '1.8rem' }}>✏️</span>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: '1.2rem' }}>Editar Ficha de Cliente</h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Actualizar datos y cortes acumulados</span>
                  </div>
                </div>
                <button 
                  onClick={() => setShowEditarClienteModal(false)} 
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.5rem', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleGuardarEditarCliente} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    👤 Nombre y Apellido *
                  </label>
                  <input 
                    type="text" 
                    required 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={clienteAEditar.nombre} 
                    onChange={e => setClienteAEditar({ ...clienteAEditar, nombre: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    📱 WhatsApp / Teléfono
                  </label>
                  <input 
                    type="text" 
                    placeholder="+56912345678" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={clienteAEditar.telefono} 
                    onChange={e => setClienteAEditar({ ...clienteAEditar, telefono: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Correo Electrónico
                  </label>
                  <input 
                    type="email" 
                    placeholder="cliente@email.com" 
                    className="input-field" 
                    style={{ margin: 0 }}
                    value={clienteAEditar.email} 
                    onChange={e => setClienteAEditar({ ...clienteAEditar, email: e.target.value })} 
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Cortes que lleva (Cortes Acumulados) ⭐
                  </label>
                  <input 
                    type="number" 
                    min="0"
                    placeholder="0"
                    className="input-field" 
                    style={{ margin: 0, fontWeight: 'bold', fontSize: '1.05rem', color: 'var(--gold-jewel)' }}
                    value={clienteAEditar.cortes_acumulados === 0 ? '' : clienteAEditar.cortes_acumulados} 
                    onChange={e => {
                      const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                      setClienteAEditar({ ...clienteAEditar, cortes_acumulados: isNaN(val) ? 0 : Math.max(0, val) });
                    }} 
                  />
                  <small style={{ color: '#aaa', fontSize: '0.75rem', marginTop: '3px', display: 'block' }}>
                    Modifica directamente cuántos cortes lleva acumulados para su próximo premio.
                  </small>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--gold-jewel)', marginBottom: '4px', fontWeight: 'bold' }}>
                    Notas CRM (Preferencias, estilo de corte...)
                  </label>
                  <textarea 
                    rows="2"
                    placeholder="Ej: Prefiere corte degradado bajo a navaja..."
                    className="input-field" 
                    style={{ margin: 0, resize: 'vertical' }}
                    value={clienteAEditar.notas_crm} 
                    onChange={e => setClienteAEditar({ ...clienteAEditar, notas_crm: e.target.value })} 
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', marginTop: '10px', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button 
                    type="button" 
                    onClick={() => {
                      const cli = clienteAEditar;
                      setClienteAEliminar(cli);
                    }}
                    style={{
                      padding: '12px 16px',
                      background: 'rgba(231, 76, 60, 0.15)',
                      border: '1px solid #e74c3c',
                      color: '#e74c3c',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontWeight: 'bold',
                      fontSize: '0.85rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    🗑️ Eliminar Cliente
                  </button>
                  <div style={{ display: 'flex', gap: '10px', flex: 1, justifyContent: 'flex-end' }}>
                    <button 
                      type="button" 
                      onClick={() => setShowEditarClienteModal(false)} 
                      style={{ padding: '12px 18px', background: 'transparent', border: '1px solid #555', color: '#ccc', borderRadius: '8px', cursor: 'pointer' }}
                    >
                      Cancelar
                    </button>
                    <button 
                      type="submit" 
                      disabled={guardandoEditarCliente}
                      className="btn-primary" 
                      style={{ padding: '12px 22px', fontWeight: 'bold' }}
                    >
                      {guardandoEditarCliente ? '💾 Guardando...' : '💾 Guardar Cambios'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Confirmar Eliminación de Cliente */}
        {clienteAEliminar && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1450, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '15px' }}>
            <div style={{ background: '#1a1a1a', borderRadius: '14px', width: '100%', maxWidth: '440px', border: '2px solid #e74c3c', padding: '24px', boxShadow: '0 15px 40px rgba(231,76,60,0.3)', animation: 'fadeIn 0.2s ease-in' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                <span style={{ fontSize: '2rem' }}>⚠️</span>
                <div>
                  <h3 style={{ margin: 0, color: '#e74c3c', fontSize: '1.2rem' }}>¿Eliminar Cliente del CRM?</h3>
                  <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Esta acción no se puede deshacer</span>
                </div>
              </div>

              <div style={{ background: 'rgba(231,76,60,0.08)', border: '1px solid rgba(231,76,60,0.25)', borderRadius: '8px', padding: '14px', marginBottom: '20px' }}>
                <p style={{ margin: '0 0 8px 0', color: '#fff', fontSize: '0.92rem' }}>
                  Estás a punto de eliminar permanentemente al cliente:
                </p>
                <div style={{ fontWeight: 'bold', color: 'var(--gold-jewel)', fontSize: '1.05rem', marginBottom: '4px' }}>
                  👤 {clienteAEliminar.nombre}
                </div>
                {clienteAEliminar.telefono && (
                  <div style={{ fontSize: '0.82rem', color: '#aaa' }}>
                    📱 WhatsApp: {clienteAEliminar.telefono}
                  </div>
                )}
                <div style={{ marginTop: '8px', fontSize: '0.78rem', color: '#e74c3c' }}>
                  ⚠️ Se borrará su ficha, historial de citas y cortes acumulados asociados.
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  disabled={eliminandoCliente}
                  onClick={() => setClienteAEliminar(null)}
                  style={{
                    padding: '10px 18px',
                    background: 'transparent',
                    border: '1px solid #555',
                    color: '#ccc',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontSize: '0.88rem'
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={eliminandoCliente}
                  onClick={() => handleEliminarCliente(clienteAEliminar)}
                  style={{
                    padding: '10px 20px',
                    background: '#e74c3c',
                    border: 'none',
                    color: '#fff',
                    borderRadius: '8px',
                    cursor: eliminandoCliente ? 'not-allowed' : 'pointer',
                    fontWeight: 'bold',
                    fontSize: '0.88rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  {eliminandoCliente ? '⏳ Eliminando...' : '🗑️ Sí, Eliminar'}
                </button>
              </div>
            </div>
          </div>
        )}
        {showVentaCatalogoModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.88)', zIndex: 1300, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: isMobile ? '10px' : '20px' }}>
            <div style={{ 
              background: '#151515', 
              borderRadius: '16px', 
              width: '100%', 
              maxWidth: '1100px', 
              maxHeight: '92vh', 
              overflowY: 'auto', 
              border: '2px solid var(--gold-jewel)', 
              padding: isMobile ? '18px' : '26px', 
              boxShadow: '0 25px 60px rgba(0,0,0,0.95)',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px'
            }}>
              
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(212, 175, 55, 0.25)', paddingBottom: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ width: '42px', height: '42px', borderRadius: '10px', background: 'rgba(212, 175, 55, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', border: '1px solid var(--gold-jewel)' }}>
                    🛒
                  </div>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--gold-jewel)', fontSize: isMobile ? '1.15rem' : '1.35rem', fontWeight: 'bold' }}>
                      Venta Directa de Catálogo (Caja)
                    </h3>
                    <span style={{ fontSize: '0.8rem', color: '#aaa' }}>
                      Vende gorras, perfumes, decants o productos de bodega y emite boleta térmica 80mm
                    </span>
                  </div>
                </div>
                <button 
                  onClick={() => setShowVentaCatalogoModal(false)} 
                  style={{ background: 'transparent', border: 'none', color: '#aaa', fontSize: '1.8rem', cursor: 'pointer', lineHeight: 1 }}
                  onMouseEnter={e => e.currentTarget.style.color = '#fff'}
                  onMouseLeave={e => e.currentTarget.style.color = '#aaa'}
                >
                  ×
                </button>
              </div>

              {/* Contenido Principal: Grid 2 Columnas */}
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: isMobile ? '1fr' : '1.25fr 1fr', 
                gap: '20px',
                alignItems: 'start'
              }}>

                {/* Columna Izquierda: Catálogo de Productos y Filtros */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', background: 'rgba(255,255,255,0.02)', padding: '16px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.06)' }}>
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ color: '#fff', fontSize: '0.95rem' }}>📦 Catálogo Disponible</strong>
                    <span style={{ fontSize: '0.78rem', color: '#888' }}>
                      {(productos || []).filter(p => Number(p.stock) > 0).length} en stock
                    </span>
                  </div>

                  {/* Buscador de Producto */}
                  <div style={{ position: 'relative' }}>
                    <input 
                      type="text"
                      className="input-field"
                      style={{ margin: 0, paddingLeft: '34px' }}
                      placeholder="Buscar por nombre, perfume, gorra..."
                      value={busquedaProdVenta}
                      onChange={e => setBusquedaProdVenta(e.target.value)}
                    />
                    <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', opacity: 0.5, fontSize: '0.85rem' }}>🔍</span>
                    {busquedaProdVenta && (
                      <button 
                        onClick={() => setBusquedaProdVenta('')}
                        style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#888', cursor: 'pointer', fontSize: '1rem' }}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {/* Filtro por Categorías */}
                  <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
                    <button
                      type="button"
                      onClick={() => setCatVentaFiltro('todas')}
                      style={{
                        padding: '5px 12px',
                        borderRadius: '20px',
                        fontSize: '0.76rem',
                        fontWeight: 'bold',
                        border: '1px solid',
                        borderColor: catVentaFiltro === 'todas' ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)',
                        background: catVentaFiltro === 'todas' ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.04)',
                        color: catVentaFiltro === 'todas' ? 'var(--gold-jewel)' : '#ccc',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      🌟 Todos
                    </button>
                    {Array.from(new Set((productos || []).map(p => p.categoria_nombre || 'General').filter(Boolean))).map(catName => (
                      <button
                        key={catName}
                        type="button"
                        onClick={() => setCatVentaFiltro(catName)}
                        style={{
                          padding: '5px 12px',
                          borderRadius: '20px',
                          fontSize: '0.76rem',
                          fontWeight: 'bold',
                          border: '1px solid',
                          borderColor: catVentaFiltro === catName ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.15)',
                          background: catVentaFiltro === catName ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.04)',
                          color: catVentaFiltro === catName ? 'var(--gold-jewel)' : '#ccc',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {catName}
                      </button>
                    ))}
                  </div>

                  {/* Grid de Productos */}
                  <div style={{ 
                    display: 'grid', 
                    gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', 
                    gap: '10px', 
                    maxHeight: '400px', 
                    overflowY: 'auto',
                    paddingRight: '4px'
                  }}>
                    {(productos || [])
                      .filter(prod => {
                        const matchCat = catVentaFiltro === 'todas' || (prod.categoria_nombre || 'General') === catVentaFiltro;
                        const matchTxt = !busquedaProdVenta || 
                          prod.nombre.toLowerCase().includes(busquedaProdVenta.toLowerCase()) || 
                          (prod.descripcion && prod.descripcion.toLowerCase().includes(busquedaProdVenta.toLowerCase()));
                        return matchCat && matchTxt;
                      })
                      .map(prod => {
                        const stockDisp = Number(prod.stock) || 0;
                        const itemEnCarro = carritoVenta.find(it => it.id === prod.id);
                        const cantEnCarro = itemEnCarro ? itemEnCarro.cantidad : 0;
                        const sinStock = stockDisp <= 0;
                        const topeStock = cantEnCarro >= stockDisp;

                        return (
                          <div 
                            key={prod.id} 
                            style={{ 
                              background: '#1f1f1f', 
                              borderRadius: '10px', 
                              border: itemEnCarro ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.08)', 
                              padding: '10px', 
                              display: 'flex', 
                              flexDirection: 'column', 
                              justifyContent: 'space-between',
                              opacity: sinStock ? 0.45 : 1,
                              transition: 'all 0.2s ease',
                              position: 'relative'
                            }}
                          >
                            {cantEnCarro > 0 && (
                              <div style={{ position: 'absolute', top: '6px', right: '6px', background: 'var(--gold-jewel)', color: '#000', fontWeight: 'bold', fontSize: '0.7rem', width: '20px', height: '20px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                {cantEnCarro}
                              </div>
                            )}

                            <div>
                              {/* Imagen o Ícono */}
                              <div style={{ width: '100%', height: '80px', borderRadius: '6px', background: 'rgba(0,0,0,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', marginBottom: '8px', position: 'relative' }}>
                                {(() => {
                                  const pImgs = prod.imagen_url ? prod.imagen_url.split(',').map(s => s.trim()).filter(Boolean) : [];
                                  const firstImg = pImgs.length > 0 ? resolveImageUrl(pImgs[0]) : '';
                                  const isGorra = (prod.nombre || '').toLowerCase().includes('gorra') || (prod.categoria_nombre || '').toLowerCase().includes('gorra');
                                  const isDecant = (prod.nombre || '').toLowerCase().includes('decant');
                                  const isPerfume = (prod.nombre || '').toLowerCase().includes('perfume') || (prod.categoria_nombre || '').toLowerCase().includes('perfume');
                                  const isAromat = (prod.nombre || '').toLowerCase().includes('aromat') || (prod.categoria_nombre || '').toLowerCase().includes('aromat');
                                  const defEmoji = isGorra ? '🧢' : (isDecant ? '🧪' : (isAromat ? '🌿' : (isPerfume ? '✨' : '🛍️')));
                                  return (
                                    <>
                                      {firstImg ? (
                                        <img 
                                          src={firstImg} 
                                          alt={prod.nombre} 
                                          style={{ width: '100%', height: '100%', objectFit: 'cover' }} 
                                          onError={(e) => { e.currentTarget.style.display = 'none'; if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = 'flex'; }}
                                        />
                                      ) : null}
                                      <div style={{ display: firstImg ? 'none' : 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', fontSize: '2rem' }}>
                                        {defEmoji}
                                      </div>
                                      {pImgs.length > 1 && (
                                        <div style={{ position: 'absolute', bottom: '3px', right: '3px', background: 'rgba(0,0,0,0.85)', color: 'var(--gold-jewel)', border: '1px solid rgba(212,175,55,0.4)', borderRadius: '3px', padding: '0 4px', fontSize: '0.62rem', fontWeight: 'bold' }}>
                                          📷 {pImgs.length}
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>

                              <div style={{ fontSize: '0.7rem', color: '#888', textTransform: 'uppercase' }}>
                                {prod.categoria_nombre || 'General'}
                              </div>
                              <div style={{ fontSize: '0.82rem', fontWeight: 'bold', color: '#fff', lineHeight: '1.2', marginTop: '2px', minHeight: '30px' }}>
                                {prod.nombre}
                              </div>
                            </div>

                            <div style={{ marginTop: '8px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                <span style={{ fontSize: '0.9rem', fontWeight: 'bold', color: '#2ecc71' }}>
                                  ${Number(prod.precio || 0).toLocaleString('es-CL')}
                                </span>
                                <span style={{ 
                                  fontSize: '0.68rem', 
                                  padding: '2px 5px', 
                                  borderRadius: '4px',
                                  fontWeight: 'bold',
                                  background: sinStock ? 'rgba(231,76,60,0.2)' : stockDisp <= 3 ? 'rgba(243,156,18,0.2)' : 'rgba(46,204,113,0.15)',
                                  color: sinStock ? '#e74c3c' : stockDisp <= 3 ? '#f39c12' : '#2ecc71'
                                }}>
                                  {sinStock ? 'Agotado' : `Stock: ${stockDisp}`}
                                </span>
                              </div>

                              <button
                                type="button"
                                disabled={sinStock || topeStock}
                                onClick={() => agregarAlCarritoVenta(prod)}
                                style={{
                                  width: '100%',
                                  padding: '6px 0',
                                  borderRadius: '6px',
                                  fontSize: '0.78rem',
                                  fontWeight: 'bold',
                                  cursor: (sinStock || topeStock) ? 'not-allowed' : 'pointer',
                                  background: itemEnCarro ? 'rgba(212, 175, 55, 0.25)' : 'rgba(255,255,255,0.08)',
                                  border: itemEnCarro ? '1px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.15)',
                                  color: itemEnCarro ? 'var(--gold-jewel)' : '#fff',
                                  transition: 'background 0.2s'
                                }}
                              >
                                {sinStock ? 'Sin Stock' : topeStock ? 'Tope Stock' : '+ Agregar'}
                              </button>
                            </div>

                          </div>
                        );
                      })}
                  </div>

                </div>

                {/* Columna Derecha: Cliente, Carrito y Confirmación */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

                  {/* 1. Datos del Cliente */}
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '14px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <strong style={{ color: 'var(--gold-jewel)', fontSize: '0.88rem' }}>👤 Datos del Comprador</strong>
                      <button
                        type="button"
                        onClick={setClienteMostradorVenta}
                        style={{ background: 'rgba(212,175,55,0.12)', border: '1px solid rgba(212,175,55,0.3)', color: 'var(--gold-jewel)', padding: '3px 8px', borderRadius: '4px', fontSize: '0.72rem', cursor: 'pointer', fontWeight: 'bold' }}
                      >
                        ⚡ Cliente Mostrador
                      </button>
                    </div>

                    {/* Buscador de Nombre con autocompletado */}
                    <div style={{ position: 'relative', marginBottom: '10px' }}>
                      <label style={{ display: 'block', fontSize: '0.75rem', color: '#aaa', marginBottom: '3px', fontWeight: 'bold' }}>
                        👤 Nombre y Apellido del Cliente *
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
                        <input 
                          type="text"
                          className="input-field"
                          style={{ margin: 0, paddingRight: '30px' }}
                          placeholder="Escribe el nombre y apellido"
                          value={ventaCatalogoForm.nombre}
                          onChange={e => handleNombreChangeVenta(e.target.value)}
                          onFocus={() => sugerenciasVentaRut.length > 0 && setShowDropdownVentaRut(true)}
                        />
                        {buscandoClienteVenta && (
                          <span style={{ position: 'absolute', right: '10px', fontSize: '0.8rem', color: 'var(--gold-jewel)' }}>⏳</span>
                        )}
                      </div>

                      {/* Dropdown de Sugerencias (Solo Nombre y Apellido) */}
                      {showDropdownVentaRut && sugerenciasVentaRut.length > 0 && (
                        <div style={{ 
                          position: 'absolute', 
                          top: '100%', 
                          left: 0, 
                          right: 0, 
                          background: '#222', 
                          border: '1px solid var(--gold-jewel)', 
                          borderRadius: '8px', 
                          zIndex: 1400, 
                          maxHeight: '180px', 
                          overflowY: 'auto',
                          boxShadow: '0 8px 20px rgba(0,0,0,0.8)'
                        }}>
                          {sugerenciasVentaRut.map(c => (
                            <div 
                              key={c.id} 
                              onClick={() => seleccionarSugerenciaVenta(c)}
                              style={{ 
                                padding: '9px 12px', 
                                borderBottom: '1px solid rgba(255,255,255,0.05)', 
                                cursor: 'pointer',
                                fontSize: '0.84rem',
                                color: '#fff'
                              }}
                              onMouseEnter={e => e.currentTarget.style.background = 'rgba(212,175,55,0.15)'}
                              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                            >
                              <div style={{ fontWeight: 'bold', color: 'var(--gold-jewel)' }}>👤 {c.nombre}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {clienteVentaEncontrado && (
                      <div style={{ background: 'rgba(46,204,113,0.12)', border: '1px solid rgba(46,204,113,0.3)', borderRadius: '6px', padding: '6px 10px', fontSize: '0.75rem', color: '#2ecc71', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>✓</span>
                        <span>Cliente Registrado: <strong>{clienteVentaEncontrado.nombre}</strong></span>
                      </div>
                    )}

                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', color: '#aaa', marginBottom: '3px' }}>📱 WhatsApp / Teléfono</label>
                      <input 
                        type="text"
                        className="input-field"
                        style={{ margin: 0 }}
                        placeholder="+569..."
                        value={ventaCatalogoForm.telefono}
                        onChange={e => setVentaCatalogoForm({ ...ventaCatalogoForm, telefono: e.target.value })}
                      />
                    </div>

                  </div>

                  {/* 2. Carrito de Compras */}
                  <div style={{ background: 'rgba(255,255,255,0.02)', padding: '14px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <strong style={{ color: '#fff', fontSize: '0.88rem' }}>🛍️ Productos en Carrito ({carritoVenta.length})</strong>
                      {carritoVenta.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setCarritoVenta([])}
                          style={{ background: 'none', border: 'none', color: '#e74c3c', fontSize: '0.72rem', cursor: 'pointer', textDecoration: 'underline' }}
                        >
                          Vaciar
                        </button>
                      )}
                    </div>

                    {carritoVenta.length === 0 ? (
                      <div style={{ padding: '24px 10px', textAlign: 'center', color: '#777', fontSize: '0.82rem', border: '1px dashed rgba(255,255,255,0.1)', borderRadius: '8px' }}>
                        👈 Selecciona productos del catálogo a la izquierda para armar la venta.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '180px', overflowY: 'auto' }}>
                        {carritoVenta.map(item => (
                          <div 
                            key={item.id}
                            style={{ 
                              display: 'flex', 
                              justifyContent: 'space-between', 
                              alignItems: 'center', 
                              background: '#1f1f1f', 
                              padding: '8px 10px', 
                              borderRadius: '8px',
                              border: '1px solid rgba(255,255,255,0.05)'
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                              <div style={{ fontSize: '0.82rem', fontWeight: 'bold', color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {item.nombre}
                              </div>
                              <div style={{ fontSize: '0.72rem', color: '#aaa' }}>
                                ${item.precio.toLocaleString('es-CL')} c/u
                              </div>
                            </div>

                            {/* Controles de Cantidad */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => modificarCantidadCarritoVenta(item.id, -1)}
                                style={{ width: '24px', height: '24px', borderRadius: '4px', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', cursor: 'pointer', fontWeight: 'bold' }}
                              >
                                -
                              </button>
                              <span style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#fff', minWidth: '18px', textAlign: 'center' }}>
                                {item.cantidad}
                              </span>
                              <button
                                type="button"
                                onClick={() => modificarCantidadCarritoVenta(item.id, 1)}
                                style={{ width: '24px', height: '24px', borderRadius: '4px', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', cursor: 'pointer', fontWeight: 'bold' }}
                              >
                                +
                              </button>
                            </div>

                            <div style={{ minWidth: '65px', textAlign: 'right', fontWeight: 'bold', color: '#2ecc71', fontSize: '0.85rem', marginLeft: '8px' }}>
                              ${(item.precio * item.cantidad).toLocaleString('es-CL')}
                            </div>

                            <button
                              type="button"
                              onClick={() => eliminarDelCarritoVenta(item.id)}
                              style={{ background: 'none', border: 'none', color: '#e74c3c', cursor: 'pointer', marginLeft: '6px', fontSize: '0.9rem' }}
                              title="Eliminar"
                            >
                              🗑️
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 3. Totales, Forma de Pago e Impresión */}
                  <div style={{ background: 'rgba(212, 175, 55, 0.05)', padding: '14px', borderRadius: '12px', border: '1px solid rgba(212, 175, 55, 0.2)' }}>
                    
                    {/* Método de Pago */}
                    <div style={{ marginBottom: '12px' }}>
                      <label style={{ display: 'block', fontSize: '0.75rem', color: '#aaa', marginBottom: '4px', fontWeight: 'bold' }}>
                        Método de Pago
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                        {[
                          { id: 'Efectivo', label: '💵 Efectivo' },
                          { id: 'Transferencia', label: '🏦 Transf.' },
                          { id: 'Tarjeta', label: '💳 Tarjeta' }
                        ].map(m => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setVentaCatalogoForm({ ...ventaCatalogoForm, metodo_pago: m.id })}
                            style={{
                              padding: '8px 4px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              fontWeight: 'bold',
                              border: '1px solid',
                              borderColor: ventaCatalogoForm.metodo_pago === m.id ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.1)',
                              background: ventaCatalogoForm.metodo_pago === m.id ? 'var(--gold-jewel)' : 'rgba(255,255,255,0.05)',
                              color: ventaCatalogoForm.metodo_pago === m.id ? '#000' : '#fff',
                              cursor: 'pointer',
                              transition: 'all 0.2s'
                            }}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Descuento si aplica */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <span style={{ fontSize: '0.8rem', color: '#aaa' }}>Descuento Promocional ($):</span>
                      <input 
                        type="number"
                        min="0"
                        className="input-field"
                        style={{ margin: 0, width: '90px', padding: '4px 8px', fontSize: '0.8rem', textAlign: 'right' }}
                        value={ventaCatalogoForm.descuento || ''}
                        placeholder="0"
                        onChange={e => setVentaCatalogoForm({ ...ventaCatalogoForm, descuento: Math.max(0, parseInt(e.target.value) || 0) })}
                      />
                    </div>

                    {/* Total a Cobrar */}
                    {(() => {
                      const subtotal = carritoVenta.reduce((sum, it) => sum + (it.precio * it.cantidad), 0);
                      const desc = Math.min(subtotal, Number(ventaCatalogoForm.descuento) || 0);
                      const totalFinal = Math.max(0, subtotal - desc);

                      return (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '10px', marginBottom: '12px' }}>
                          <span style={{ fontSize: '1rem', fontWeight: 'bold', color: '#fff' }}>TOTAL A COBRAR:</span>
                          <span style={{ fontSize: '1.45rem', fontWeight: 'bold', color: 'var(--gold-jewel)' }}>
                            ${totalFinal.toLocaleString('es-CL')}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Checkbox Imprimir Boleta Térmica */}
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.82rem', color: '#fff', marginBottom: '14px' }}>
                      <input 
                        type="checkbox"
                        checked={imprimirBoletaVenta}
                        onChange={e => setImprimirBoletaVenta(e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--gold-jewel)' }}
                      />
                      <span>🖨️ <strong>Imprimir Boleta Térmica 80mm</strong> al confirmar</span>
                    </label>

                    {/* Botones de Acción */}
                    <div style={{ display: 'flex', gap: '10px' }}>
                      <button
                        type="button"
                        disabled={guardandoVentaCatalogo || carritoVenta.length === 0}
                        onClick={() => handleConfirmarVentaCatalogo(imprimirBoletaVenta)}
                        className="btn-primary"
                        style={{
                          flex: 2,
                          padding: '12px',
                          fontWeight: 'bold',
                          fontSize: '0.95rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                          opacity: (guardandoVentaCatalogo || carritoVenta.length === 0) ? 0.5 : 1,
                          cursor: (guardandoVentaCatalogo || carritoVenta.length === 0) ? 'not-allowed' : 'pointer'
                        }}
                      >
                        {guardandoVentaCatalogo ? '⏳ Procesando Venta...' : '✅ Confirmar Venta'}
                      </button>

                      <button
                        type="button"
                        className="btn-outline-gold"
                        onClick={() => setShowVentaCatalogoModal(false)}
                        style={{ flex: 1, padding: '12px', fontSize: '0.85rem' }}
                      >
                        Cancelar
                      </button>
                    </div>

                  </div>

                </div>

              </div>

            </div>
          </div>
        )}

        {/* --- MODAL PANTALLA COMPLETA / LIGHTBOX DE PRODUCTO EN ADMIN --- */}
        {previewGaleriaAdmin && (() => {
          const listImgs = previewGaleriaAdmin.images || [];
          const currentIdx = previewGaleriaAdmin.index || 0;
          const currentUrl = listImgs[currentIdx];
          const hasMultiple = listImgs.length > 1;

          const nextBigImg = (e) => {
            if (e) e.stopPropagation();
            if (hasMultiple) {
              setPreviewGaleriaAdmin(prev => ({
                ...prev,
                index: (prev.index + 1) % listImgs.length
              }));
            }
          };

          const prevBigImg = (e) => {
            if (e) e.stopPropagation();
            if (hasMultiple) {
              setPreviewGaleriaAdmin(prev => ({
                ...prev,
                index: (prev.index - 1 + listImgs.length) % listImgs.length
              }));
            }
          };

          return (
            <div 
              className="lightbox-modal"
              style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.96)',
                backdropFilter: 'blur(14px)',
                zIndex: 9999,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '12px 10px',
                userSelect: 'none',
                touchAction: 'pan-y'
              }}
              onClick={() => setPreviewGaleriaAdmin(null)}
            >
              {/* Top Bar */}
              <div 
                style={{
                  width: '100%',
                  maxWidth: '900px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  background: 'rgba(20,20,20,0.85)',
                  borderRadius: '12px',
                  border: '1px solid rgba(255,255,255,0.1)',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.6)',
                  zIndex: 10000
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>
                    {previewGaleriaAdmin.title || 'Foto de Producto'}
                  </span>
                  {hasMultiple && (
                    <span style={{ 
                      background: 'rgba(212, 175, 55, 0.2)', 
                      color: 'var(--gold-jewel)', 
                      border: '1px solid var(--gold-jewel)',
                      padding: '2px 10px', 
                      borderRadius: '12px', 
                      fontSize: '0.8rem',
                      fontWeight: 'bold'
                    }}>
                      📷 {currentIdx + 1} / {listImgs.length}
                    </span>
                  )}
                </div>

                <button 
                  onClick={() => setPreviewGaleriaAdmin(null)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.15)',
                    border: '1px solid rgba(255, 255, 255, 0.3)',
                    color: '#fff',
                    width: '38px',
                    height: '38px',
                    borderRadius: '50%',
                    fontSize: '1.3rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.5)'
                  }}
                  title="Cerrar"
                >
                  ✕
                </button>
              </div>

              {/* Center Image */}
              <div 
                style={{
                  position: 'relative',
                  width: '100%',
                  maxWidth: '960px',
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '10px 0',
                  overflow: 'hidden'
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {currentUrl ? (
                  <img 
                    key={currentIdx}
                    src={resolveImageUrl(currentUrl)} 
                    alt={previewGaleriaAdmin.title || 'Foto'} 
                    className="lightbox-content"
                    style={{
                      maxWidth: '100%',
                      maxHeight: hasMultiple ? '66vh' : '74vh',
                      objectFit: 'contain',
                      borderRadius: '12px',
                      boxShadow: '0 12px 40px rgba(0,0,0,0.95), 0 0 25px rgba(212,175,55,0.25)'
                    }}
                    onError={(e) => { e.target.src = '/icon-192.png'; }}
                  />
                ) : (
                  <div style={{ fontSize: '5rem' }}>🛍️</div>
                )}

                {/* Botones de navegación */}
                {hasMultiple && (
                  <>
                    <button 
                      onClick={prevBigImg}
                      className="lightbox-nav-btn"
                      style={{
                        position: 'absolute',
                        left: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'rgba(0,0,0,0.85)',
                        border: '2px solid var(--gold-jewel)',
                        color: 'var(--gold-jewel)',
                        borderRadius: '50%',
                        width: '52px',
                        height: '52px',
                        fontSize: '2rem',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 6px 20px rgba(0,0,0,0.9), 0 0 10px rgba(212,175,55,0.4)',
                        zIndex: 10010
                      }}
                      title="Foto anterior"
                    >
                      ‹
                    </button>
                    <button 
                      onClick={nextBigImg}
                      className="lightbox-nav-btn"
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'rgba(0,0,0,0.85)',
                        border: '2px solid var(--gold-jewel)',
                        color: 'var(--gold-jewel)',
                        borderRadius: '50%',
                        width: '52px',
                        height: '52px',
                        fontSize: '2rem',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 6px 20px rgba(0,0,0,0.9), 0 0 10px rgba(212,175,55,0.4)',
                        zIndex: 10010
                      }}
                      title="Siguiente foto"
                    >
                      ›
                    </button>
                  </>
                )}
              </div>

              {/* Bottom Strip */}
              {hasMultiple && (
                <div 
                  style={{
                    width: '100%',
                    maxWidth: '900px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '8px',
                    zIndex: 10000
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div 
                    style={{
                      display: 'flex',
                      gap: '8px',
                      padding: '6px 12px',
                      background: 'rgba(15,15,15,0.85)',
                      borderRadius: '25px',
                      border: '1px solid rgba(212,175,55,0.3)',
                      maxWidth: '100%',
                      overflowX: 'auto',
                      boxShadow: '0 4px 15px rgba(0,0,0,0.7)'
                    }}
                  >
                    {listImgs.map((img, i) => (
                      <button
                        key={i}
                        onClick={() => setPreviewGaleriaAdmin(prev => ({ ...prev, index: i }))}
                        style={{
                          width: '46px',
                          height: '46px',
                          borderRadius: '8px',
                          overflow: 'hidden',
                          padding: 0,
                          border: i === currentIdx ? '2px solid var(--gold-jewel)' : '1px solid rgba(255,255,255,0.2)',
                          background: '#111',
                          cursor: 'pointer',
                          boxShadow: i === currentIdx ? '0 0 10px rgba(212,175,55,0.8)' : 'none',
                          flexShrink: 0,
                          transform: i === currentIdx ? 'scale(1.08)' : 'scale(1)',
                          transition: 'all 0.2s ease'
                        }}
                      >
                        <img src={resolveImageUrl(img)} alt={`Thumb ${i}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

    </div>
  );
}
