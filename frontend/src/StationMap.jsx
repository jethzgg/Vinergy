import { useEffect, useRef, useState } from 'react'
import { circle } from '@turf/circle'
import 'maplibre-gl/dist/maplibre-gl.css'
import { pinColor } from './lib/pinColor.js'
import { SAMPLE_ORIGINS } from './lib/searchOptions.js'

const styleUrl = import.meta.env.VITE_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty'
const emptyArea = { type: 'FeatureCollection', features: [] }
const position = ({ lat, lng }) => [lng, lat]

export default function StationMap({ query, stations, selectedId, hoveredId, onSelect, onHover, onError }) {
  const container = useRef(null)
  const pins = useRef(new Map())
  const [renderer, setRenderer] = useState(null)

  useEffect(() => {
    let active = true
    let map
    const unavailable = () => {
      if (active) onError('Không tải được bản đồ. Kiểm tra kết nối mạng và khả năng hỗ trợ WebGL.')
    }
    const timer = setTimeout(unavailable, 20000)
    import('maplibre-gl').then(({ default: sdk }) => {
      if (!active) return
      map = new sdk.Map({
        container: container.current, style: styleUrl, zoom: 13, center: position(SAMPLE_ORIGINS[0]),
        attributionControl: { compact: false },
      })
      map.addControl(new sdk.NavigationControl(), 'top-right')
      // Wait for the initial viewport to settle before treating tile errors as
      // an outage. A single missing tile can coexist with a usable basemap.
      let tileFailed = false
      let tileLoaded = false
      const isBasemapSource = id => ['raster', 'vector'].includes(map.getSource(id)?.type)
      map.on('error', event => {
        if (!map.getStyle()) unavailable()
        else if (event.sourceId && isBasemapSource(event.sourceId)) tileFailed = true
      })
      map.on('sourcedata', event => {
        if (event.tile && isBasemapSource(event.sourceId)) tileLoaded = true
      })
      map.once('idle', () => {
        if (tileFailed && !tileLoaded) unavailable()
      })
      map.on('webglcontextlost', unavailable)
      map.once('load', () => {
        if (!active) return
        clearTimeout(timer)
        map.addSource('search-radius', { type: 'geojson', data: emptyArea })
        map.addLayer({ id: 'search-radius', type: 'fill', source: 'search-radius',
          paint: { 'fill-color': '#059669', 'fill-opacity': 0.08 } })
        map.addLayer({ id: 'search-outline', type: 'line', source: 'search-radius',
          paint: { 'line-color': '#059669', 'line-width': 1 } })
        setRenderer({ map, sdk })
      })
    }).catch(unavailable)
    return () => {
      active = false
      clearTimeout(timer)
      map?.remove()
    }
  }, [onError])

  useEffect(() => {
    if (!renderer) return
    const { map, sdk } = renderer
    const point = query && position(query)
    map.getSource('search-radius').setData(query?.radius_km ? circle(point, query.radius_km) : emptyArea)
    if (!query) return
    const dot = document.createElement('span')
    dot.className = 'vg-origin__dot block'
    dot.title = 'Điểm xuất phát'
    const origin = new sdk.Marker({ element: dot }).setLngLat(point).addTo(map)
    const bounds = new sdk.LngLatBounds(point, point)
    for (const station of stations) {
      const id = station.station_id
      const label = document.createElement('button')
      label.type = 'button'
      label.title = id + ' — ' + station.name
      label.setAttribute('aria-label', label.title)
      label.className = 'vg-pin__inner num rounded border-2 border-white px-2 py-1 text-xs font-semibold text-white'
      label.textContent = id
      label.style.backgroundColor = pinColor(station, query.service_type)
      label.onclick = () => onSelect(id)
      label.onpointerenter = label.onfocus = () => onHover(id)
      label.onpointerleave = label.onblur = () => onHover(null)
      const wrapper = document.createElement('div')
      wrapper.append(label)
      const coords = position(station.coordinates)
      const marker = new sdk.Marker({ element: wrapper, anchor: 'bottom' }).setLngLat(coords).addTo(map)
      bounds.extend(coords)
      pins.current.set(id, { marker, wrapper })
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
      pins.current.forEach(({ marker }) => marker.remove())
      pins.current.clear()
    }
  }, [renderer, query, stations, onSelect, onHover])

  useEffect(() => {
    for (const [id, { wrapper }] of pins.current) {
      wrapper.classList.toggle('vg-pin--selected', id === selectedId)
      wrapper.classList.toggle('vg-pin--active', id === selectedId || id === hoveredId)
      wrapper.style.zIndex = id === selectedId ? '12' : id === hoveredId ? '11' : '10'
    }
  }, [renderer, selectedId, hoveredId, stations])

  useEffect(() => {
    const pin = pins.current.get(selectedId)
    if (pin) renderer.map.setCenter(pin.marker.getLngLat())
  }, [renderer, selectedId])

  return <div ref={container} className="h-full w-full" />
}
