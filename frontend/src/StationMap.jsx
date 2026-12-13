import { useEffect, useRef, useState } from 'react'
import { circle } from '@turf/circle'
import 'maplibre-gl/dist/maplibre-gl.css'
import { pinColor } from './lib/pinColor.js'
import { getStationName, SAMPLE_ORIGINS } from './lib/searchOptions.js'

const styleUrl = import.meta.env.VITE_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty'
const loadTimeoutMs = 20_000
const emptyArea = { type: 'FeatureCollection', features: [] }
const position = ({ lat, lng }) => [lng, lat]

// MapLibre's public loaded flags also count missing tiles as settled. Its tile
// managers expose the tiles selected for drawing, including cached fallback tiles.
function visibleBasemapSources(map) {
  return Object.values(map.style.tileManagers).filter(manager =>
    manager.used && ['raster', 'vector'].includes(manager.getSource().type))
}

function hasUsableTile(manager) {
  return manager.getRenderableIds().some(id => {
    const tile = manager.getTileByID(id)
    // Vector 404s can produce a loaded placeholder with no decoded feature index.
    return tile?.texture || tile?.latestFeatureIndex
  })
}

export default function StationMap({ query, stations, selectedId, hoveredId, onSelect, onHover, onError }) {
  const container = useRef(null)
  const pins = useRef(new Map())
  const radiusArea = useRef(emptyArea)
  const [missingTiles, setMissingTiles] = useState(false)
  const [renderer, setRenderer] = useState(null)

  useEffect(() => {
    let active = true
    let map
    let coverageTimer
    const unavailable = () => {
      if (active) onError('Không tải được bản đồ. Kiểm tra kết nối mạng và khả năng hỗ trợ WebGL.')
    }
    const timer = setTimeout(unavailable, loadTimeoutMs)
    import('maplibre-gl').then(({ default: sdk }) => {
      if (!active) return
      map = new sdk.Map({
        container: container.current, style: styleUrl, zoom: 13, center: position(SAMPLE_ORIGINS[0]),
        attributionControl: { compact: false },
      })
      map.addControl(new sdk.NavigationControl(), 'top-right')
      map.on('error', () => {
        if (!map.getStyle()) unavailable()
      })
      let styleReady = false
      let waitingSince = null
      const checkCoverage = () => {
        clearTimeout(coverageTimer)
        coverageTimer = undefined
        if (!active || !styleReady || !container.current?.clientHeight) return
        const sources = visibleBasemapSources(map)
        if (!sources.length || sources.some(hasUsableTile)) {
          waitingSince = null
          setMissingTiles(false)
          return
        }
        waitingSince ??= performance.now()
        const pending = sources.some(manager => !manager.getSource().loaded() || !manager.areTilesLoaded())
        if (!pending || performance.now() - waitingSince >= loadTimeoutMs) setMissingTiles(true)
        if (pending) scheduleCheck()
      }
      // The last 404 may settle without an idle frame. Coalesce load events
      // without postponing the deadline when more requests arrive.
      const scheduleCheck = () => {
        coverageTimer ??= setTimeout(checkCoverage, 250)
      }
      const retryTiles = () => {
        if (!styleReady) return
        const style = map.getStyle()
        styleReady = false
        waitingSince = performance.now()
        setMissingTiles(false)
        // Recreate sources to abort their old tile requests while keeping the map and markers.
        map.setStyle(style, { diff: false })
      }
      map.on('sourcedataloading', scheduleCheck)
      map.on('moveend', scheduleCheck)
      map.on('idle', checkCoverage)
      map.on('webglcontextlost', unavailable)
      map.on('style.load', () => {
        styleReady = true
        map.getSource('search-radius')?.setData(radiusArea.current)
        scheduleCheck()
      })
      map.once('style.load', () => {
        if (!active) return
        clearTimeout(timer)
        map.addSource('search-radius', { type: 'geojson', data: emptyArea })
        map.addLayer({ id: 'search-radius', type: 'fill', source: 'search-radius',
          paint: { 'fill-color': '#059669', 'fill-opacity': 0.08 } })
        map.addLayer({ id: 'search-outline', type: 'line', source: 'search-radius',
          paint: { 'line-color': '#059669', 'line-width': 1 } })
        setRenderer({ map, sdk, retryTiles })
      })
    }).catch(unavailable)
    return () => {
      active = false
      clearTimeout(coverageTimer)
      clearTimeout(timer)
      map?.remove()
    }
  }, [onError])

  useEffect(() => {
    if (!renderer) return
    const { map, sdk } = renderer
    const point = query && position(query)
    radiusArea.current = query?.radius_km ? circle(point, query.radius_km) : emptyArea
    map.getSource('search-radius')?.setData(radiusArea.current)
    if (!query) return
    const dot = document.createElement('span')
    dot.className = 'vg-origin__dot block'
    dot.title = 'Điểm xuất phát'
    dot.setAttribute('role', 'img')
    dot.setAttribute('aria-label', dot.title)
    const origin = new sdk.Marker({ element: dot }).setLngLat(point).addTo(map)
    const bounds = new sdk.LngLatBounds(point, point)
    for (const station of stations) {
      const id = station.station_id
      const label = document.createElement('button')
      label.type = 'button'
      label.title = id + ' — ' + getStationName(station)
      label.setAttribute('aria-label', label.title)
      const badge = document.createElement('span')
      badge.className = 'vg-pin__inner num rounded border-2 border-white px-2 py-1 text-xs font-semibold text-white'
      badge.textContent = id
      label.append(badge)
      badge.style.backgroundColor = pinColor(station, query.service_type)
      label.onclick = () => onSelect(id)
      label.onpointerenter = label.onfocus = () => onHover(id)
      label.onpointerleave = label.onblur = () => onHover(null)
      const coords = position(station.coordinates)
      const marker = new sdk.Marker({ element: label, anchor: 'bottom' }).setLngLat(coords).addTo(map)
      bounds.extend(coords)
      pins.current.set(id, marker)
    }
    const fit = () => {
      const el = container.current
      if (!el?.clientHeight || !el.clientWidth) return
      map.resize()
      if (stations.length) map.fitBounds(bounds, { padding: Math.min(42, el.clientHeight / 4, el.clientWidth / 4), maxZoom: 16, duration: 0 })
      else map.jumpTo({ center: point, zoom: 14 })
    }
    const observer = new ResizeObserver(fit)
    observer.observe(container.current)
    fit()
    return () => {
      observer.disconnect()
      origin.remove()
      pins.current.forEach(marker => marker.remove())
      pins.current.clear()
    }
  }, [renderer, query, stations, onSelect, onHover])

  useEffect(() => {
    for (const [id, marker] of pins.current) {
      const wrapper = marker.getElement()
      wrapper.classList.toggle('vg-pin--selected', id === selectedId)
      wrapper.classList.toggle('vg-pin--active', id === selectedId || id === hoveredId)
      wrapper.style.zIndex = id === selectedId ? '12' : id === hoveredId ? '11' : '10'
    }
  }, [renderer, selectedId, hoveredId, stations])

  useEffect(() => {
    const pin = pins.current.get(selectedId)
    if (pin) renderer.map.setCenter(pin.getLngLat())
  }, [renderer, selectedId])

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      {missingTiles && renderer && (
        <div className="absolute left-2 top-2 z-10 flex max-w-[80%] flex-wrap items-center gap-2 rounded bg-white px-3 py-2 text-xs shadow">
          <span role="status">Không tải được bản đồ nền tại khu vực này.</span>
          <button type="button" onClick={renderer.retryTiles} className="rounded border px-2 py-1 font-semibold">
            Tải lại bản đồ
          </button>
        </div>
      )}
    </div>
  )
}
