// imageHelper.js - Resuelve URLs de imágenes de forma segura en local y producción

/**
 * Divide una cadena de múltiples URLs separadas por coma SIN romper data URLs Base64
 * (que contienen una coma interna: "data:image/jpeg;base64,/9j/...").
 */
export const splitImageUrls = (url) => {
  if (!url) return [];
  if (Array.isArray(url)) {
    return url.flatMap(item => splitImageUrls(item)).filter(Boolean);
  }
  const str = String(url).trim();
  if (!str) return [];

  // Si contiene data:image/, reconstruir los pares "data:image/...;base64," + payload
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

/**
 * Resuelve una URL de imagen a su ruta válida en Vite/Apache.
 * Si recibe múltiples URLs separadas por coma (productos con varias fotos), toma la primera foto principal.
 */
export const resolveImageUrl = (url, defaultFallback = '') => {
  if (!url) return defaultFallback;

  const list = splitImageUrls(url);
  const targetUrl = list[0] || '';
  if (!targetUrl) return defaultFallback;

  // Si es Base64 o URL absoluta externa (http / https)
  if (targetUrl.startsWith('data:') || targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
    return targetUrl;
  }

  // Archivos subidos dinámicamente en el backend (/backend/uploads/... o uploads/...)
  if (targetUrl.includes('uploads/')) {
    const cleanPath = targetUrl.startsWith('/') ? targetUrl : `/${targetUrl}`;
    if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      const uploadPart = cleanPath.replace('/backend', '');
      return `http://localhost:8000${uploadPart}`;
    }
    return cleanPath.startsWith('/backend') ? cleanPath : `/backend${cleanPath}`;
  }

  // Archivos estáticos en /assets o en la raíz (/Logo_romana_dorado.png, /gorra_trucker.png, etc.)
  if (targetUrl.startsWith('/')) {
    return targetUrl;
  }

  return `/${targetUrl}`;
};

/**
 * Parsea y resuelve todas las fotos de un producto (para objetos con 1 o más fotos).
 * Retorna siempre un array de URLs válidas.
 */
export const resolveProductImages = (url, defaultFallback = '') => {
  const rawList = splitImageUrls(url);
  const resolved = rawList.map(item => resolveImageUrl(item)).filter(Boolean);
  if (resolved.length === 0 && defaultFallback) {
    return [defaultFallback];
  }
  return resolved;
};
