<?php
require 'db.php';
require_once 'mailer.php';

// Asegurar categorías del catálogo (Insumos Capilares, Perfumes Nicho, Aromatizantes, etc.)
try {
    $catCapilaresOld = $pdo->query("SELECT id FROM categorias WHERE nombre = 'Capilares'")->fetchColumn();
    if ($catCapilaresOld) {
        $pdo->prepare("UPDATE categorias SET nombre = 'Insumos Capilares' WHERE id = ?")->execute([$catCapilaresOld]);
    }
    $categoriasRequeridas = ['Gorras y Accesorios', 'Perfumes Hombre', 'Perfumes Mujer', 'Perfumes Nicho', 'Insumos Capilares', 'Aromatizantes'];
    foreach ($categoriasRequeridas as $catReq) {
        $stmtCatCheck = $pdo->prepare("SELECT id FROM categorias WHERE nombre = ?");
        $stmtCatCheck->execute([$catReq]);
        if (!$stmtCatCheck->fetchColumn()) {
            $pdo->prepare("INSERT INTO categorias (nombre) VALUES (?)")->execute([$catReq]);
        }
    }
} catch (\Exception $eCat) {}

$action = $_GET['action'] ?? '';

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    switch ($action) {
        case 'get_fecha_servidor':
            $tz = new DateTimeZone('America/Santiago');
            $hoyDt = new DateTime('now', $tz);
            $hoyStr = $hoyDt->format('Y-m-d');
            $horaStr = $hoyDt->format('H:i');
            $diasNombres = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
            $mesesNombres = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
            $diasDisponibles = [];
            for ($i = 1; $i <= 10; $i++) {
                $d = clone $hoyDt;
                $d->modify("+$i day");
                $w = (int)$d->format('w');
                $diaNum = (int)$d->format('j');
                $mesNum = (int)$d->format('n');
                $fechaStr = $d->format('Y-m-d');
                $label = ($i === 1)
                    ? "Mañana ({$diasNombres[$w]} {$diaNum})"
                    : "{$diasNombres[$w]} {$diaNum} {$mesesNombres[$mesNum]}";
                $diasDisponibles[] = [
                    'label' => $label,
                    'fecha' => $fechaStr
                ];
            }
            $mananaDt = clone $hoyDt;
            $mananaDt->modify('+1 day');
            $pasadoDt = clone $hoyDt;
            $pasadoDt->modify('+2 day');
            echo json_encode([
                'fecha_hoy' => $hoyStr,
                'fecha_manana' => $mananaDt->format('Y-m-d'),
                'fecha_pasado_manana' => $pasadoDt->format('Y-m-d'),
                'hora_actual' => $horaStr,
                'anio' => (int)$hoyDt->format('Y'),
                'dias_disponibles' => $diasDisponibles
            ]);
            break;
        case 'get_barberos':
            $stmt = $pdo->query("SELECT id, nombre, foto_perfil FROM trabajadores WHERE activo = 1");
            echo json_encode($stmt->fetchAll());
            break;
        case 'get_servicios':
            $stmt = $pdo->query("SELECT id, nombre, descripcion, precio, es_corte FROM servicios WHERE activo = 1");
            echo json_encode($stmt->fetchAll());
            break;
        case 'get_productos':
            $stmt = $pdo->query("SELECT p.id, p.nombre, p.descripcion, p.precio, p.stock, p.imagen_url, p.ventas, c.nombre as categoria FROM productos p JOIN categorias c ON p.categoria_id = c.id");
            echo json_encode($stmt->fetchAll());
            break;
        case 'get_horarios_ocupados':
            $trabajador_id = intval($_GET['trabajador_id'] ?? 0);
            $fecha = !empty($_GET['fecha']) ? trim($_GET['fecha']) : '';
            $stmt = $pdo->prepare("SELECT SUBSTRING(hora, 1, 5) FROM citas WHERE trabajador_id = ? AND fecha = ? AND estado NOT IN ('Cancelada')");
            $stmt->execute([$trabajador_id, $fecha]);
            echo json_encode($stmt->fetchAll(PDO::FETCH_COLUMN));
            break;
        case 'get_crm_config':
            $stmt = $pdo->prepare("SELECT valor FROM configuraciones WHERE clave = 'meta_cortes_premio'");
            $stmt->execute();
            $meta = $stmt->fetchColumn();
            echo json_encode([
                "meta_cortes_premio" => intval($meta ?: 3)
            ]);
            break;
        case 'get_citas_trabajador':
            $trabajador_id = intval($_GET['trabajador_id'] ?? 0);
            $fecha = !empty($_GET['fecha']) ? trim($_GET['fecha']) : date('Y-m-d');
            // Traer citas del trabajador para la fecha consultada, usando LEFT JOIN para que citas con clientes nuevos nunca se oculten
            $stmt = $pdo->prepare("
                SELECT c.id, 
                       SUBSTRING(c.hora, 1, 5) as hora, 
                       c.fecha, 
                       c.estado, 
                       COALESCE(cl.nombre, 'Cliente') as nombre, 
                       cl.foto_perfil as foto, 
                       cl.rut as rut,
                       cl.telefono as telefono,
                       c.cliente_id,
                       COALESCE(cl.cortes_acumulados, 0) + 1 as cortes, 
                       COALESCE(cl.cortes_acumulados, 0) as cortes_acumulados,
                       IFNULL((SELECT GROUP_CONCAT(s.nombre SEPARATOR ' + ') FROM cita_detalle cd JOIN servicios s ON cd.servicio_id = s.id WHERE cd.cita_id = c.id), 'Corte / Barbería') as servicio_nombre
                FROM citas c
                LEFT JOIN clientes cl ON c.cliente_id = cl.id
                WHERE c.trabajador_id = ? AND c.fecha = ? AND c.estado NOT IN ('Cancelada')
                ORDER BY c.hora ASC
            ");
            $stmt->execute([$trabajador_id, $fecha]);
            echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
            break;
        case 'get_resumen_agenda_trabajador':
            $trabajador_id = intval($_GET['trabajador_id'] ?? 0);
            $hoy = date('Y-m-d');
            $limite = date('Y-m-d', strtotime('+14 days'));
            $stmt = $pdo->prepare("
                SELECT fecha, COUNT(*) as total
                FROM citas
                WHERE trabajador_id = ? AND fecha BETWEEN ? AND ? AND estado NOT IN ('Cancelada')
                GROUP BY fecha
            ");
            $stmt->execute([$trabajador_id, $hoy, $limite]);
            $resumen = [];
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $resumen[$row['fecha']] = intval($row['total']);
            }
            echo json_encode($resumen);
            break;
        case 'get_proximas_citas_trabajador':
            $trabajador_id = intval($_GET['trabajador_id'] ?? 0);
            $hoy = date('Y-m-d');
            $stmt = $pdo->prepare("
                SELECT c.id, 
                       SUBSTRING(c.hora, 1, 5) as hora, 
                       c.fecha, 
                       c.estado, 
                       COALESCE(cl.nombre, 'Cliente') as nombre, 
                       cl.foto_perfil as foto, 
                       cl.rut as rut,
                       cl.telefono as telefono,
                       c.cliente_id,
                       IFNULL((SELECT GROUP_CONCAT(s.nombre SEPARATOR ' + ') FROM cita_detalle cd JOIN servicios s ON cd.servicio_id = s.id WHERE cd.cita_id = c.id), 'Corte / Barbería') as servicio_nombre
                FROM citas c
                LEFT JOIN clientes cl ON c.cliente_id = cl.id
                WHERE c.trabajador_id = ? AND c.fecha >= ? AND c.estado NOT IN ('Cancelada')
                ORDER BY c.fecha ASC, c.hora ASC
                LIMIT 15
            ");
            $stmt->execute([$trabajador_id, $hoy]);
            echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
            break;
        case 'get_citas_cliente':
            $qRaw = trim($_GET['q'] ?? ($_GET['nombre'] ?? ($_GET['telefono'] ?? ($_GET['rut'] ?? ''))));
            $cliente_id = intval($_GET['cliente_id'] ?? 0);
            $clienteIds = [];
            if ($cliente_id > 0) {
                $clienteIds[] = $cliente_id;
            }
            if (empty($clienteIds) && !empty($qRaw)) {
                $qDigits = preg_replace('/[^0-9kK]/i', '', $qRaw);
                $likeText = "%" . $qRaw . "%";
                $likePhone = !empty($qDigits) ? ("%" . $qDigits . "%") : "__NO_MATCH__";
                $stmtCli = $pdo->prepare("
                    SELECT id FROM clientes 
                    WHERE LOWER(TRIM(nombre)) LIKE LOWER(?)
                       OR (REPLACE(REPLACE(REPLACE(telefono, '+', ''), ' ', ''), '-', '') LIKE ? AND ? != '__NO_MATCH__')
                       OR REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ?
                       OR UPPER(rut) = ?
                    LIMIT 20
                ");
                $stmtCli->execute([$likeText, $likePhone, $likePhone, strtoupper($qDigits), strtoupper($qRaw)]);
                $clienteIds = $stmtCli->fetchAll(PDO::FETCH_COLUMN);
            }
            if (empty($clienteIds)) {
                echo json_encode([]);
                break;
            }
            $placeholders = implode(',', array_fill(0, count($clienteIds), '?'));
            $stmt = $pdo->prepare("
                SELECT c.id, c.fecha, c.hora, c.estado, c.total_pagado,
                       cl.nombre as cliente_nombre, cl.telefono as cliente_telefono,
                       t.nombre as barbero_nombre, t.foto_perfil as barbero_foto,
                       IFNULL((SELECT GROUP_CONCAT(s.nombre SEPARATOR ' + ') FROM cita_detalle cd JOIN servicios s ON cd.servicio_id = s.id WHERE cd.cita_id = c.id), 'Servicio de Barbería') as servicios_nombres,
                       IFNULL((SELECT SUM(cd.precio_cobrado) FROM cita_detalle cd WHERE cd.cita_id = c.id), 14000) as total_estimado
                FROM citas c
                JOIN trabajadores t ON c.trabajador_id = t.id
                LEFT JOIN clientes cl ON c.cliente_id = cl.id
                WHERE c.cliente_id IN ($placeholders) AND c.estado IN ('Pendiente', 'Terminado_Esperando_Pago') AND c.fecha >= CURDATE()
                ORDER BY c.fecha ASC, c.hora ASC
            ");
            $stmt->execute($clienteIds);
            echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
            break;
        case 'get_mis_pagos_trabajador':
            $trabajador_id = $_GET['trabajador_id'] ?? 0;
            $stmt = $pdo->prepare("
                SELECT id, periodo_inicio, periodo_fin, monto, fecha_pago, metodo_pago, numero_comprobante, notas, fecha_registro
                FROM pagos_trabajadores
                WHERE trabajador_id = ?
                ORDER BY fecha_pago DESC, id DESC
            ");
            $stmt->execute([$trabajador_id]);
            echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
            break;
        case 'search_clientes':
            $q = trim($_GET['q'] ?? '');
            if (empty($q)) {
                echo json_encode([]);
                break;
            }
            $qDigits = preg_replace('/[^0-9kK]/i', '', $q);
            $likeDigits = !empty($qDigits) ? ("%" . $qDigits . "%") : "__NO_MATCH__";
            $likeText = "%" . $q . "%";
            
            $stmt = $pdo->prepare("
                SELECT id, nombre, rut, telefono, email, cortes_acumulados 
                FROM clientes 
                WHERE nombre LIKE ?
                   OR (REPLACE(REPLACE(REPLACE(telefono, '+', ''), ' ', ''), '-', '') LIKE ? AND ? != '__NO_MATCH__')
                   OR (REPLACE(REPLACE(rut, '.', ''), '-', '') LIKE ? AND ? != '__NO_MATCH__')
                   OR rut LIKE ? 
                ORDER BY 
                   CASE 
                     WHEN nombre LIKE ? THEN 1 
                     WHEN telefono LIKE ? THEN 2 
                     ELSE 3 
                   END, 
                   nombre ASC 
                LIMIT 10
            ");
            $stmt->execute([$likeText, $likeDigits, $likeDigits, $likeDigits, $likeDigits, $likeText, $likeText, $likeText]);
            echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
            break;
        case 'get_cliente_by_rut':
            $rutRaw = $_GET['rut'] ?? '';
            $rutClean = strtoupper(preg_replace('/[^0-9K]/i', '', $rutRaw));
            if (empty($rutClean)) {
                echo json_encode(['found' => false]);
                break;
            }
            $stmt = $pdo->prepare("
                SELECT id, nombre, rut, telefono, email, cortes_acumulados 
                FROM clientes 
                WHERE REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? 
                   OR UPPER(rut) = ? 
                LIMIT 1
            ");
            $stmt->execute([$rutClean, strtoupper(trim($rutRaw))]);
            $cli = $stmt->fetch();
            echo json_encode($cli ?: ['found' => false]);
            break;
        case 'get_pedidos_by_rut':
            $qRaw = trim($_GET['rut'] ?? ($_GET['q'] ?? ''));
            if (empty($qRaw)) {
                echo json_encode(['found' => false, 'pedidos' => []]);
                break;
            }
            $qDigits = strtoupper(preg_replace('/[^0-9K]/i', '', $qRaw));
            $likeText = "%" . $qRaw . "%";
            $likePhone = !empty($qDigits) ? ("%" . $qDigits . "%") : "__NO_MATCH__";
            $stmtCli = $pdo->prepare("
                SELECT id, nombre, rut, telefono 
                FROM clientes 
                WHERE LOWER(TRIM(nombre)) = LOWER(?)
                   OR LOWER(TRIM(nombre)) LIKE LOWER(?)
                   OR (REPLACE(REPLACE(REPLACE(telefono, '+', ''), ' ', ''), '-', '') LIKE ? AND ? != '__NO_MATCH__')
                   OR (REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? AND ? != '')
                   OR UPPER(rut) = ? 
                ORDER BY CASE WHEN LOWER(TRIM(nombre)) = LOWER(?) THEN 1 ELSE 2 END
                LIMIT 1
            ");
            $stmtCli->execute([$qRaw, $likeText, $likePhone, $likePhone, $qDigits, $qDigits, strtoupper($qRaw), $qRaw]);
            $cli = $stmtCli->fetch();
            if (!$cli) {
                echo json_encode(['found' => false, 'pedidos' => []]);
                break;
            }
            
            $stmtPed = $pdo->prepare("
                SELECT p.id, p.total, p.estado, p.fecha_creacion,
                       GROUP_CONCAT(CONCAT(pd.cantidad, 'x ', pr.nombre, ' ($', pd.precio_unitario, ')') SEPARATOR ', ') AS detalle_items
                FROM pedidos p
                LEFT JOIN pedido_detalle pd ON p.id = pd.pedido_id
                LEFT JOIN productos pr ON pd.producto_id = pr.id
                WHERE p.cliente_id = ?
                GROUP BY p.id
                ORDER BY p.fecha_creacion DESC
            ");
            $stmtPed->execute([$cli['id']]);
            $pedidos = $stmtPed->fetchAll();
            $stmtDetCli = $pdo->prepare("
                SELECT pd.cantidad, COALESCE(pr.nombre, 'Producto') as producto, pd.precio_unitario, pr.id as producto_id, pr.imagen_url
                FROM pedido_detalle pd
                LEFT JOIN productos pr ON pd.producto_id = pr.id
                WHERE pd.pedido_id = ?
            ");
            foreach ($pedidos as &$pedCli) {
                $stmtDetCli->execute([$pedCli['id']]);
                $pedCli['detalles'] = $stmtDetCli->fetchAll(PDO::FETCH_ASSOC);
            }
            unset($pedCli);
            echo json_encode(['found' => true, 'cliente' => $cli, 'pedidos' => $pedidos]);
            break;
        case 'get_mis_pedidos':
            $cliente_id = $_GET['cliente_id'] ?? 0;
            $stmt = $pdo->prepare("SELECT id, estado, total, fecha_creacion FROM pedidos WHERE cliente_id = ? ORDER BY fecha_creacion DESC");
            $stmt->execute([$cliente_id]);
            echo json_encode($stmt->fetchAll());
            break;
        default:
            echo json_encode(["error" => "Invalid action"]);
    }
} elseif ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = json_decode(file_get_contents("php://input"), true);
    
    switch ($action) {
        case 'update_profile':
            try {
                $stmt = $pdo->prepare("UPDATE clientes SET rut = ?, telefono = ?, email = ? WHERE id = ?");
                $email = empty($data['email']) ? null : $data['email'];
                $stmt->execute([$data['rut'], $data['telefono'], $email, $data['cliente_id']]);
                echo json_encode(["status" => "success"]);
            } catch (PDOException $e) {
                http_response_code(500);
                echo json_encode(["error" => "Error BD: " . $e->getMessage()]);
            }
            break;
        case 'agendar_cita':
            $cliente_id = $data['cliente_id'] ?? null;
            $rut = isset($data['rut']) ? trim($data['rut']) : null;
            $telefono = isset($data['telefono']) ? trim($data['telefono']) : null;
            $montoCustom = (isset($data['monto']) && $data['monto'] !== null && $data['monto'] !== '') ? (float)$data['monto'] : null;
            $fechaCita = !empty($data['fecha']) ? trim($data['fecha']) : date('Y-m-d');
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $fechaCita) || intval(substr($fechaCita, 0, 4)) < 2024) {
                echo json_encode(["status" => "error", "error" => "La fecha seleccionada no es válida (" . htmlspecialchars($fechaCita) . "). Actualiza la app e intenta nuevamente."]);
                break;
            }
            $hoyActual = date('Y-m-d');
            $esPasado = ($fechaCita < $hoyActual);
            $esStaff = !empty($data['es_staff']) || !empty($data['marcar_pagada']);

            // PUNTO 2: Bloquear agendas del mismo día para clientes online
            if (!$esStaff && $fechaCita <= $hoyActual) {
                echo json_encode(["status" => "error", "error" => "No se puede agendar para el mismo día. Por favor selecciona a partir de mañana o acércate a la barbería para atención presencial."]);
                break;
            }

            // LIMITACIÓN DE HORARIO ESTRICTO: 10:00 AM a 19:00 HRS
            $horaRaw = trim($data['hora'] ?? '');
            if (empty($horaRaw)) {
                echo json_encode(["status" => "error", "error" => "Debes seleccionar una hora para la cita."]);
                break;
            }
            $horaParts = explode(':', $horaRaw);
            $h = intval($horaParts[0] ?? 0);
            $m = intval($horaParts[1] ?? 0);
            if ($h < 10 || $h > 19 || ($h === 19 && $m > 0)) {
                echo json_encode(["status" => "error", "error" => "El horario de atención es exclusivamente de 10:00 a 19:00 hrs. No se pueden agendar horas fuera de este horario."]);
                break;
            }
            $horaCita = sprintf('%02d:%02d:00', $h, $m);

            $marcarPagada = !empty($data['marcar_pagada']) || !empty($data['ya_pagada']) || (($data['estado'] ?? '') === 'Completada') || $esPasado;
            $metodoPago = !empty($data['metodo_pago']) ? trim($data['metodo_pago']) : 'Efectivo';
            $descuento = isset($data['descuento']) ? (float)$data['descuento'] : 0;
            $estadoCita = $marcarPagada ? 'Completada' : ($data['estado'] ?? 'Pendiente');
            
            $nombreIngresado = !empty($data['nombre']) ? trim($data['nombre']) : '';

            // Caso 1: Se pasó cliente_id explícito
            if ($cliente_id) {
                // Verificar si existe y actualizar nombre si en DB era genérico y nos mandaron uno real
                $stmtCheckNom = $pdo->prepare("SELECT id, nombre, rut FROM clientes WHERE id = ?");
                $stmtCheckNom->execute([$cliente_id]);
                $cExistente = $stmtCheckNom->fetch(PDO::FETCH_ASSOC);
                if ($cExistente) {
                    $nomDb = trim($cExistente['nombre'] ?? '');
                    if (!empty($nombreIngresado) && (empty($nomDb) || stripos($nomDb, 'Cliente ') === 0 || $nomDb === ($cExistente['rut'] ?? ''))) {
                        $pdo->prepare("UPDATE clientes SET nombre = ? WHERE id = ?")->execute([$nombreIngresado, $cliente_id]);
                    }
                }
            }

            // Caso 2: No hay cliente_id pero tenemos RUT
            if (!$cliente_id && !empty($rut)) {
                $rutClean = strtoupper(preg_replace('/[^0-9K]/i', '', $rut));
                $stmtCli = $pdo->prepare("SELECT id, nombre, rut FROM clientes WHERE REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? OR UPPER(rut) = ? LIMIT 1");
                $stmtCli->execute([$rutClean, strtoupper(trim($rut))]);
                $cliEncontrado = $stmtCli->fetch(PDO::FETCH_ASSOC);
                if ($cliEncontrado) {
                    $cliente_id = $cliEncontrado['id'];
                    $nomDb = trim($cliEncontrado['nombre'] ?? '');
                    // Si el nombre en DB era genérico ("Cliente 20998995") y nos entregan un nombre real, actualizarlo en la cartera de clientes
                    if (!empty($nombreIngresado) && (empty($nomDb) || stripos($nomDb, 'Cliente ') === 0 || $nomDb === ($cliEncontrado['rut'] ?? ''))) {
                        $pdo->prepare("UPDATE clientes SET nombre = ? WHERE id = ?")->execute([$nombreIngresado, $cliente_id]);
                    }
                } else {
                    // No encontrado por RUT: buscar si por coincidencia existe por nombre exacto
                    if (!empty($nombreIngresado)) {
                        $stmtCliNom = $pdo->prepare("SELECT id, rut FROM clientes WHERE LOWER(TRIM(nombre)) = LOWER(?) LIMIT 1");
                        $stmtCliNom->execute([$nombreIngresado]);
                        $cliPorNom = $stmtCliNom->fetch(PDO::FETCH_ASSOC);
                        if ($cliPorNom) {
                            $cliente_id = $cliPorNom['id'];
                            if (empty($cliPorNom['rut']) || stripos($cliPorNom['rut'], 'EX-') === 0) {
                                $pdo->prepare("UPDATE clientes SET rut = ? WHERE id = ?")->execute([$rut, $cliente_id]);
                            }
                        }
                    }
                    // Si sigue sin existir, crear nuevo cliente en cartera de clientes
                    if (!$cliente_id) {
                        $nombreFinalNuevo = !empty($nombreIngresado) ? $nombreIngresado : 'Cliente ' . substr($rutClean, 0, 8);
                        $dummy_email = "cliente_" . preg_replace('/[^0-9kK]/', '', $rut) . "_" . rand(100, 999) . "@laromana.cl";
                        $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email, cortes_acumulados) VALUES (?, ?, ?, ?, 0)");
                        $stmtIns->execute([$rut, $nombreFinalNuevo, $telefono, $dummy_email]);
                        $cliente_id = $pdo->lastInsertId();
                    }
                }
            }

            // Caso 3: No hay cliente_id y NO se envió RUT, pero SÍ se envió Nombre o Teléfono
            if (!$cliente_id && empty($rut) && (!empty($nombreIngresado) || !empty($telefono))) {
                $cliPorNom = null;
                if (!empty($nombreIngresado)) {
                    $stmtCliNom = $pdo->prepare("SELECT id, rut, telefono FROM clientes WHERE LOWER(TRIM(nombre)) = LOWER(?) LIMIT 1");
                    $stmtCliNom->execute([$nombreIngresado]);
                    $cliPorNom = $stmtCliNom->fetch(PDO::FETCH_ASSOC);
                }
                if (!$cliPorNom && !empty($telefono)) {
                    $telDigits = preg_replace('/[^0-9]/', '', $telefono);
                    if (strlen($telDigits) >= 6) {
                        $stmtCliTel = $pdo->prepare("SELECT id, rut, telefono FROM clientes WHERE REPLACE(REPLACE(REPLACE(telefono, '+', ''), ' ', ''), '-', '') LIKE ? LIMIT 1");
                        $stmtCliTel->execute(["%" . $telDigits . "%"]);
                        $cliPorNom = $stmtCliTel->fetch(PDO::FETCH_ASSOC);
                    }
                }
                if ($cliPorNom) {
                    $cliente_id = $cliPorNom['id'];
                    $rut = $cliPorNom['rut'];
                } else {
                    // Nuevo cliente registrado solo con nombre y WhatsApp -> agregar a cartera de clientes
                    $randDigits = rand(10000000, 99999999);
                    $dummyRut = "C-" . substr($randDigits, 0, 7) . "-K";
                    $dummy_email = "express_" . $randDigits . "@laromana.cl";
                    $nombreNuevo = !empty($nombreIngresado) ? $nombreIngresado : ('Cliente ' . ($telefono ?: substr($randDigits, 0, 4)));
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email, cortes_acumulados) VALUES (?, ?, ?, ?, 0)");
                    $stmtIns->execute([$dummyRut, $nombreNuevo, $telefono, $dummy_email]);
                    $cliente_id = $pdo->lastInsertId();
                    $rut = $dummyRut;
                }
            }

            if (!$cliente_id) {
                echo json_encode(["status" => "error", "error" => "Debes indicar tu Nombre y Apellido para agendar la cita."]);
                break;
            }

            // Validar que el cliente no tenga ya una cita activa ese mismo día con cualquier barbero
            if (!$esStaff && $cliente_id) {
                $stmtCitaDuplicada = $pdo->prepare("SELECT id FROM citas WHERE cliente_id = ? AND fecha = ? AND estado NOT IN ('Cancelada') LIMIT 1");
                $stmtCitaDuplicada->execute([$cliente_id, $fechaCita]);
                if ($stmtCitaDuplicada->fetchColumn()) {
                    echo json_encode(["status" => "error", "error" => "Ya tienes una cita agendada para el día " . $fechaCita . ". Para modificarla o reagendar, cancela tu cita anterior en Mis Citas."]);
                    break;
                }
            }

            // Si el cliente ya existe y nos envía teléfono nuevo, lo actualizamos
            if (!empty($telefono) && $cliente_id) {
                $stmtUpd = $pdo->prepare("UPDATE clientes SET telefono = ? WHERE id = ?");
                $stmtUpd->execute([$telefono, $cliente_id]);
            }

            // Calcular monto o servicios
            $servicios = !empty($data['servicios']) && is_array($data['servicios']) ? $data['servicios'] : [];
            $subtotalCalc = 0;
            $detallesParaInsertar = [];

            if (!empty($servicios)) {
                foreach ($servicios as $servId) {
                    $s = $pdo->prepare("SELECT id, precio FROM servicios WHERE id = ?");
                    $s->execute([$servId]);
                    $rowS = $s->fetch(PDO::FETCH_ASSOC);
                    $precioDb = $rowS ? (float)$rowS['precio'] : 0;
                    $precioFinal = ($montoCustom !== null && count($servicios) === 1) ? $montoCustom : ($precioDb ?: 0);
                    if ($precioFinal <= 0 && $montoCustom !== null && $montoCustom > 0) {
                        $precioFinal = $montoCustom;
                    }
                    if ($precioFinal <= 0) $precioFinal = 14000;
                    $subtotalCalc += $precioFinal;
                    $detallesParaInsertar[] = ['servicio_id' => $servId, 'precio' => $precioFinal];
                }
            } else {
                $sDefault = $pdo->query("SELECT id, precio FROM servicios ORDER BY es_corte DESC, id ASC LIMIT 1")->fetch(PDO::FETCH_ASSOC);
                $servId = $sDefault ? $sDefault['id'] : 1;
                $precioFinal = ($montoCustom !== null && $montoCustom > 0) ? $montoCustom : ($sDefault ? (float)($sDefault['precio'] ?: 14000) : 14000);
                if ($precioFinal <= 0) $precioFinal = 14000;
                $subtotalCalc = $precioFinal;
                $detallesParaInsertar[] = ['servicio_id' => $servId, 'precio' => $precioFinal];
            }

            $totalPagado = $marcarPagada ? max(0, $subtotalCalc - $descuento) : null;
            $metodoPagoFinal = $marcarPagada ? $metodoPago : null;

            // Validar que el barbero no tenga ya una cita ocupada a esa misma fecha y hora
            if (!empty($data['trabajador_id'])) {
                $stmtHorarioOcupado = $pdo->prepare("SELECT id FROM citas WHERE trabajador_id = ? AND fecha = ? AND SUBSTRING(hora, 1, 5) = ? AND estado NOT IN ('Cancelada') LIMIT 1");
                $stmtHorarioOcupado->execute([$data['trabajador_id'], $fechaCita, sprintf('%02d:%02d', $h, $m)]);
                if ($stmtHorarioOcupado->fetchColumn()) {
                    echo json_encode(["status" => "error", "error" => "El horario de las " . sprintf('%02d:%02d', $h, $m) . " hrs ya está reservado con este barbero. Por favor elige otro horario disponible."]);
                    break;
                }
            }

            $stmt = $pdo->prepare("INSERT INTO citas (cliente_id, trabajador_id, fecha, hora, estado, metodo_pago, descuento, total_pagado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
            $stmt->execute([$cliente_id, $data['trabajador_id'], $fechaCita, $horaCita, $estadoCita, $metodoPagoFinal, $descuento, $totalPagado]);
            $citaId = $pdo->lastInsertId();
            
            // Insertar detalles garantizados
            $stmtDet = $pdo->prepare("INSERT INTO cita_detalle (cita_id, servicio_id, precio_cobrado) VALUES (?, ?, ?)");
            foreach ($detallesParaInsertar as $det) {
                $stmtDet->execute([$citaId, $det['servicio_id'], $det['precio']]);
            }

            // Si fue marcada como completada y pagada, sumamos el corte acumulado al cliente
            if ($marcarPagada && $cliente_id) {
                $pdo->prepare("UPDATE clientes SET cortes_acumulados = cortes_acumulados + 1 WHERE id = ?")->execute([$cliente_id]);
            }
            
            echo json_encode([
                "status" => "success", 
                "cita_id" => $citaId, 
                "cliente_id" => $cliente_id,
                "marcar_pagada" => $marcarPagada,
                "estado" => $estadoCita,
                "subtotal" => $subtotalCalc,
                "total_pagado" => $totalPagado
            ]);
            break;
        case 'venta_directa_caja':
            $cliente_id = !empty($data['cliente_id']) ? intval($data['cliente_id']) : null;
            $rut = isset($data['rut']) ? trim($data['rut']) : null;
            $nombre = isset($data['nombre']) ? trim($data['nombre']) : '';
            $telefono = isset($data['telefono']) ? trim($data['telefono']) : null;
            $email = isset($data['email']) ? trim($data['email']) : null;
            $carrito = $data['carrito'] ?? [];
            $total = floatval($data['total'] ?? 0);
            $descuento = floatval($data['descuento'] ?? 0);
            $metodo_pago = !empty($data['metodo_pago']) ? trim($data['metodo_pago']) : 'Efectivo';
            $estado = !empty($data['estado']) ? trim($data['estado']) : 'Pagado';

            if (empty($carrito) || !is_array($carrito)) {
                echo json_encode(["status" => "error", "message" => "El carrito de venta no contiene productos."]);
                break;
            }

            // Calcular subtotal y total robustamente en backend
            $subtotalCalc = 0;
            foreach ($carrito as $item) {
                $cant = max(1, intval($item['cantidad'] ?? 1));
                $pr = floatval($item['precio'] ?? 0);
                $subtotalCalc += ($pr * $cant);
            }
            if ($total <= 0 && $subtotalCalc > 0) {
                $total = max(0, $subtotalCalc - $descuento);
            }

            if (!$cliente_id && !empty($nombre) && stripos($nombre, 'Cliente Mostrador') === false) {
                $stmtCliNom = $pdo->prepare("SELECT id, rut, nombre, telefono, email FROM clientes WHERE LOWER(TRIM(nombre)) = LOWER(?) LIMIT 1");
                $stmtCliNom->execute([$nombre]);
                $cliPorNom = $stmtCliNom->fetch();
                if ($cliPorNom) {
                    $cliente_id = $cliPorNom['id'];
                    $rut = $cliPorNom['rut'];
                    if (!empty($telefono) && empty($cliPorNom['telefono'])) {
                        $pdo->prepare("UPDATE clientes SET telefono = ? WHERE id = ?")->execute([$telefono, $cliente_id]);
                    }
                } elseif (empty($rut) || $rut === '11.111.111-1') {
                    $randDigits = rand(10000000, 99999999);
                    $dummyRut = "C-" . substr($randDigits, 0, 7) . "-K";
                    $emailFinal = !empty($email) ? $email : ("cliente_" . $randDigits . "@laromana.cl");
                    $hash = password_hash('123456', PASSWORD_DEFAULT);
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email, password_hash) VALUES (?, ?, ?, ?, ?)");
                    $stmtIns->execute([$dummyRut, $nombre, $telefono, $emailFinal, $hash]);
                    $cliente_id = $pdo->lastInsertId();
                    $rut = $dummyRut;
                }
            }

            if (!$cliente_id && !empty($rut) && $rut !== '11.111.111-1') {
                $rutClean = strtoupper(preg_replace('/[^0-9K]/i', '', $rut));
                $stmtCli = $pdo->prepare("SELECT id, nombre, telefono, email FROM clientes WHERE REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? OR UPPER(rut) = ? LIMIT 1");
                $stmtCli->execute([$rutClean, strtoupper(trim($rut))]);
                $cliExistente = $stmtCli->fetch();
                
                if ($cliExistente) {
                    $cliente_id = $cliExistente['id'];
                    $nombre = !empty($nombre) ? $nombre : $cliExistente['nombre'];
                    if (!empty($telefono) && empty($cliExistente['telefono'])) {
                        $pdo->prepare("UPDATE clientes SET telefono = ? WHERE id = ?")->execute([$telefono, $cliente_id]);
                    }
                } else {
                    $nombreFinal = !empty($nombre) ? $nombre : ('Cliente ' . substr($rut, 0, 8));
                    $emailFinal = !empty($email) ? $email : ("cliente_" . preg_replace('/[^0-9kK]/', '', $rut) . "@laromana.cl");
                    $hash = password_hash('123456', PASSWORD_DEFAULT);
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email, password_hash) VALUES (?, ?, ?, ?, ?)");
                    $stmtIns->execute([substr($rut, 0, 12), $nombreFinal, $telefono, $emailFinal, $hash]);
                    $cliente_id = $pdo->lastInsertId();
                    $nombre = $nombreFinal;
                }
            } elseif (!$cliente_id) {
                $stmtGen = $pdo->query("SELECT id, nombre FROM clientes WHERE rut IN ('MOSTRADOR-1', '11.111.111-1') OR nombre LIKE 'Cliente Mostrador%' LIMIT 1")->fetch();
                if ($stmtGen) {
                    $cliente_id = $stmtGen['id'];
                    $nombre = !empty($nombre) ? $nombre : $stmtGen['nombre'];
                } else {
                    $hash = password_hash('123456', PASSWORD_DEFAULT);
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, email, password_hash) VALUES ('MOSTRADOR-1', 'Cliente Mostrador', 'mostrador@laromana.cl', ?)");
                    $stmtIns->execute([$hash]);
                    $cliente_id = $pdo->lastInsertId();
                    $nombre = 'Cliente Mostrador';
                }
            }

            try {
                $pdo->beginTransaction();

                try {
                    $stmtPed = $pdo->prepare("INSERT INTO pedidos (cliente_id, total, estado, metodo_pago, fecha_creacion) VALUES (?, ?, ?, ?, NOW())");
                    $stmtPed->execute([$cliente_id, $total, $estado, $metodo_pago]);
                } catch (\Exception $exPed) {
                    $stmtPed = $pdo->prepare("INSERT INTO pedidos (cliente_id, total, estado, fecha_creacion) VALUES (?, ?, ?, NOW())");
                    $stmtPed->execute([$cliente_id, $total, $estado]);
                }
                $pedido_id = $pdo->lastInsertId();

                $stmtDet = $pdo->prepare("INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)");
                $stmtStock = $pdo->prepare("UPDATE productos SET stock = GREATEST(0, stock - ?), ventas = ventas + ? WHERE id = ?");

                $detallesResumen = [];

                foreach ($carrito as $item) {
                    $prod_id = intval($item['id']);
                    $cantidad = max(1, intval($item['cantidad'] ?? 1));
                    $precio_unit = floatval($item['precio'] ?? 0);

                    $stmtDet->execute([$pedido_id, $prod_id, $cantidad, $precio_unit]);
                    $stmtStock->execute([$cantidad, $cantidad, $prod_id]);

                    $detallesResumen[] = [
                        'producto_id' => $prod_id,
                        'nombre' => $item['nombre'] ?? 'Producto',
                        'cantidad' => $cantidad,
                        'precio_unitario' => $precio_unit,
                        'subtotal' => $precio_unit * $cantidad
                    ];
                }

                $pdo->commit();

                echo json_encode([
                    "status" => "success",
                    "message" => "Venta de catálogo registrada exitosamente en caja.",
                    "pedido_id" => $pedido_id,
                    "folio" => "LR-VTA-" . str_pad($pedido_id, 4, '0', STR_PAD_LEFT),
                    "cliente_id" => $cliente_id,
                    "cliente_nombre" => $nombre,
                    "cliente_rut" => $rut,
                    "cliente_telefono" => $telefono,
                    "total" => $total,
                    "descuento" => $descuento,
                    "metodo_pago" => $metodo_pago,
                    "fecha" => date('Y-m-d H:i:s'),
                    "detalles" => $detallesResumen
                ]);

            } catch (\Exception $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                http_response_code(500);
                echo json_encode(["status" => "error", "message" => "Error procesando la venta: " . $e->getMessage()]);
            }
            break;
        case 'nuevo_pedido':
            $cliente_id = $data['cliente_id'] ?? null;
            $rut = isset($data['rut']) ? trim($data['rut']) : null;
            $nombrePed = isset($data['nombre']) ? trim($data['nombre']) : '';
            $telefono = isset($data['telefono']) ? trim($data['telefono']) : null;
            
            if (!$cliente_id && !empty($rut)) {
                $rutClean = strtoupper(preg_replace('/[^0-9K]/i', '', $rut));
                $stmtCli = $pdo->prepare("SELECT id FROM clientes WHERE REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? OR UPPER(rut) = ? LIMIT 1");
                $stmtCli->execute([$rutClean, strtoupper(trim($rut))]);
                $cliente_id = $stmtCli->fetchColumn();
                if (!$cliente_id) {
                    $nombre = !empty($nombrePed) ? $nombrePed : 'Cliente ' . substr($rut, 0, 8);
                    $email = $data['email'] ?? ("cliente_" . preg_replace('/[^0-9kK]/', '', $rut) . "@laromana.cl");
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email) VALUES (?, ?, ?, ?)");
                    $stmtIns->execute([$rut, $nombre, $telefono, $email]);
                    $cliente_id = $pdo->lastInsertId();
                }
            }

            if (!$cliente_id && !empty($nombrePed)) {
                $stmtCliNom = $pdo->prepare("SELECT id FROM clientes WHERE LOWER(TRIM(nombre)) = LOWER(?) LIMIT 1");
                $stmtCliNom->execute([$nombrePed]);
                $cliente_id = $stmtCliNom->fetchColumn();
                if (!$cliente_id) {
                    $randDigits = rand(10000000, 99999999);
                    $dummyRut = "C-" . substr($randDigits, 0, 7) . "-K";
                    $email = $data['email'] ?? ("cliente_" . $randDigits . "@laromana.cl");
                    $stmtIns = $pdo->prepare("INSERT INTO clientes (rut, nombre, telefono, email) VALUES (?, ?, ?, ?)");
                    $stmtIns->execute([$dummyRut, $nombrePed, $telefono, $email]);
                    $cliente_id = $pdo->lastInsertId();
                }
            }

            if (!$cliente_id) {
                echo json_encode(["error" => "Debes ingresar tu Nombre y Apellido para emitir tu ticket."]);
                break;
            }

            if (!empty($telefono) && $cliente_id) {
                $stmtUpd = $pdo->prepare("UPDATE clientes SET telefono = ? WHERE id = ?");
                $stmtUpd->execute([$telefono, $cliente_id]);
            }

            $stmt = $pdo->prepare("INSERT INTO pedidos (cliente_id, total) VALUES (?, ?)");
            $stmt->execute([$cliente_id, $data['total']]);
            $pedidoId = $pdo->lastInsertId();
            
            $stmtDet = $pdo->prepare("INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)");
            foreach ($data['carrito'] as $item) {
                $stmtDet->execute([$pedidoId, $item['id'], $item['cantidad'], $item['precio']]);
            }
            $responseJson = json_encode(["status" => "success", "pedido_id" => $pedidoId]);
            
            // Forzar respuesta inmediata al frontend (Fire and Forget)
            ignore_user_abort(true);
            ob_start();
            echo $responseJson;
            header("Connection: close");
            header("Content-Length: " . ob_get_length());
            ob_end_flush();
            @ob_flush();
            flush();
            if (function_exists('fastcgi_finish_request')) {
                fastcgi_finish_request();
            }

            // Enviar correo en segundo plano
            $stmtCli = $pdo->prepare("SELECT email, nombre FROM clientes WHERE id = ?");
            $stmtCli->execute([$data['cliente_id']]);
            $cliente = $stmtCli->fetch();
            if ($cliente && $cliente['email']) {
                $asunto = "Pedido Recibido ORD-$pedidoId - La Romana";
                $cuerpo = "<h2>¡Hola {$cliente['nombre']}!</h2><p>Tu pedido <strong>ORD-$pedidoId</strong> ha sido registrado correctamente por un total de <strong>$" . number_format($data['total'], 0, ',', '.') . "</strong>.</p><p>Acércate a la caja en la barbería para pagarlo y retirarlo.</p>";
                enviarCorreo($cliente['email'], $asunto, $cuerpo);
            }

            break;
        case 'finalizar_cita':
            try {
                // Asegurar tabla historial_recompensas
                try {
                    $pdo->exec("CREATE TABLE IF NOT EXISTS historial_recompensas (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        cliente_id INT NOT NULL,
                        cita_id INT DEFAULT NULL,
                        aroma_decant VARCHAR(255) NOT NULL,
                        fecha_entrega TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        INDEX idx_cliente (cliente_id)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
                } catch (\Exception $eTable) {}

                $cita_id = intval($data['cita_id'] ?? 0);
                $descuento = isset($data['descuento']) ? (float)$data['descuento'] : 0;
                $metodo_pago = $data['metodo_pago'] ?? 'Efectivo';
                $decant_producto_id = $data['decant_producto_id'] ?? null;
                $aroma_decant = trim($data['aroma_decant'] ?? ($data['decant_entregado'] ?? ($data['aromaVIP'] ?? '')));
                $subtotalInput = isset($data['subtotal']) ? (float)$data['subtotal'] : (isset($data['monto']) ? (float)$data['monto'] : null);
                
                // Si el usuario especificó o modificó el subtotal en el modal de cobro:
                if ($subtotalInput !== null) {
                    $subtotal = max(0, $subtotalInput);
                    
                    // Verificar si existen registros en cita_detalle
                    $checkDet = $pdo->prepare("SELECT id FROM cita_detalle WHERE cita_id = ?");
                    $checkDet->execute([$cita_id]);
                    $detalles = $checkDet->fetchAll(PDO::FETCH_COLUMN);
                    
                    if (empty($detalles)) {
                        // Si no había cita_detalle, insertar con el servicio por defecto y el subtotal ingresado
                        $sDefault = $pdo->query("SELECT id FROM servicios ORDER BY es_corte DESC, id ASC LIMIT 1")->fetchColumn();
                        $servId = $sDefault ?: 1;
                        $pdo->prepare("INSERT INTO cita_detalle (cita_id, servicio_id, precio_cobrado) VALUES (?, ?, ?)")
                            ->execute([$cita_id, $servId, $subtotal]);
                    } else {
                        // Si hay registros, actualizar el primero con el monto total para que SUM(precio_cobrado) sea exacto
                        $pdo->prepare("UPDATE cita_detalle SET precio_cobrado = ? WHERE id = ?")
                            ->execute([$subtotal, $detalles[0]]);
                        for ($i = 1; $i < count($detalles); $i++) {
                            $pdo->prepare("UPDATE cita_detalle SET precio_cobrado = 0 WHERE id = ?")->execute([$detalles[$i]]);
                        }
                    }
                } else {
                    // Calcular total_pagado = subtotal - descuento desde BD
                    $subQ = $pdo->prepare("SELECT SUM(precio_cobrado) FROM cita_detalle WHERE cita_id = ?");
                    $subQ->execute([$cita_id]);
                    $subtotal = (float)$subQ->fetchColumn();
                }

                $total_pagado = max(0, $subtotal - $descuento);
                
                // Determinar si se entregó un decant / regalo
                $decantNombre = null;
                if ($decant_producto_id) {
                    $sProd = $pdo->prepare("SELECT nombre, stock FROM productos WHERE id = ?");
                    $sProd->execute([$decant_producto_id]);
                    $prod = $sProd->fetch();
                    if ($prod) {
                        $decantNombre = $prod['nombre'];
                        if (intval($prod['stock']) > 0) {
                            $pdo->prepare("UPDATE productos SET stock = GREATEST(0, stock - 1) WHERE id = ?")->execute([$decant_producto_id]);
                        }
                    }
                } elseif (!empty($aroma_decant)) {
                    $decantNombre = $aroma_decant;
                    // Intentar descontar stock si coincide con bodega
                    try {
                        $sMatch = $pdo->prepare("SELECT id, stock FROM productos WHERE LOWER(nombre) = LOWER(?) OR nombre LIKE ? LIMIT 1");
                        $sMatch->execute([$decantNombre, "%$decantNombre%"]);
                        $prodMatch = $sMatch->fetch();
                        if ($prodMatch && intval($prodMatch['stock']) > 0) {
                            $pdo->prepare("UPDATE productos SET stock = GREATEST(0, stock - 1) WHERE id = ?")->execute([$prodMatch['id']]);
                        }
                    } catch (\Exception $eStk) {}
                }

                // Obtener cliente_id de la cita
                $sCli = $pdo->prepare("SELECT cliente_id FROM citas WHERE id = ?");
                $sCli->execute([$cita_id]);
                $cliente_id = $sCli->fetchColumn();

                if ($decantNombre && $cliente_id) {
                    // Guardar en historial_recompensas
                    $pdo->prepare("INSERT INTO historial_recompensas (cliente_id, cita_id, aroma_decant, fecha_entrega) VALUES (?, ?, ?, NOW())")
                        ->execute([$cliente_id, $cita_id, $decantNombre]);
                    
                    // Resetear o descontar cortes acumulados
                    $meta = 3;
                    try {
                        $stmtMeta = $pdo->query("SELECT valor FROM configuraciones WHERE clave = 'meta_cortes_premio'");
                        $metaVal = $stmtMeta ? $stmtMeta->fetchColumn() : 3;
                        if ($metaVal) $meta = intval($metaVal);
                    } catch (\Exception $eM) {}

                    $pdo->prepare("UPDATE clientes SET cortes_acumulados = GREATEST(0, COALESCE(cortes_acumulados, 0) - ?) WHERE id = ?")->execute([$meta, $cliente_id]);

                    // Completar cita con decant
                    $stmt = $pdo->prepare("UPDATE citas SET estado = 'Completada', descuento = ?, metodo_pago = ?, decant_entregado = ?, total_pagado = ? WHERE id = ?");
                    $stmt->execute([$descuento, $metodo_pago, $decantNombre, $total_pagado, $cita_id]);
                } else {
                    // Normal finalizar (sin regalo decant)
                    $stmt = $pdo->prepare("UPDATE citas SET estado = 'Completada', descuento = ?, metodo_pago = ?, total_pagado = ? WHERE id = ?");
                    $stmt->execute([$descuento, $metodo_pago, $total_pagado, $cita_id]);
                    
                    // Incrementar corte al cliente
                    if ($cliente_id) {
                        $pdo->prepare("UPDATE clientes SET cortes_acumulados = COALESCE(cortes_acumulados, 0) + 1 WHERE id = ?")->execute([$cliente_id]);
                    }
                }

                echo json_encode(["status" => "success", "decant_entregado" => $decantNombre]);
            } catch (\Exception $e) {
                echo json_encode(["status" => "error", "error" => "Error al finalizar cita: " . $e->getMessage()]);
            }
            break;
        case 'derivar_a_caja':
            $cita_id = $data['cita_id'] ?? 0;
            $stmt = $pdo->prepare("UPDATE citas SET estado = 'Terminado_Esperando_Pago' WHERE id = ?");
            $stmt->execute([$cita_id]);
            echo json_encode(["status" => "success"]);
            break;
        case 'update_password_trabajador':
            // Idealmente aquí se verificaría la sesión. Para demo validamos el ID.
            $hash = password_hash($data['new_password'], PASSWORD_DEFAULT);
            $stmt = $pdo->prepare("UPDATE trabajadores SET password_hash = ? WHERE id = ?");
            $stmt->execute([$hash, $data['trabajador_id']]);
            echo json_encode(["status" => "success"]);
            break;
        case 'cancelar_cita_cliente':
            $cita_id = intval($data['cita_id'] ?? 0);
            $rut = trim($data['rut'] ?? '');
            $cliente_id = intval($data['cliente_id'] ?? 0);

            if ($cita_id <= 0) {
                echo json_encode(["status" => "error", "error" => "ID de cita inválido."]);
                break;
            }

            if (!$cliente_id && !empty($rut)) {
                $rutClean = strtoupper(preg_replace('/[^0-9K]/i', '', $rut));
                $stmtC = $pdo->prepare("SELECT id FROM clientes WHERE REPLACE(REPLACE(UPPER(rut), '.', ''), '-', '') = ? OR UPPER(rut) = ? LIMIT 1");
                $stmtC->execute([$rutClean, strtoupper($rut)]);
                $cliente_id = $stmtC->fetchColumn();
            }

            if ($cliente_id > 0) {
                $stmt = $pdo->prepare("UPDATE citas SET estado = 'Cancelada' WHERE id = ? AND cliente_id = ? AND estado IN ('Pendiente', 'Terminado_Esperando_Pago')");
                $stmt->execute([$cita_id, $cliente_id]);
            } else {
                $stmt = $pdo->prepare("UPDATE citas SET estado = 'Cancelada' WHERE id = ? AND estado IN ('Pendiente', 'Terminado_Esperando_Pago')");
                $stmt->execute([$cita_id]);
            }

            if ($stmt->rowCount() > 0) {
                echo json_encode(["status" => "success", "message" => "Cita cancelada exitosamente."]);
            } else {
                echo json_encode(["status" => "error", "error" => "No se pudo cancelar la cita (quizás ya fue atendida o ya estaba cancelada)."]);
            }
            break;
        default:
            echo json_encode(["error" => "Invalid action"]);
    }
}
?>
