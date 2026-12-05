import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import { finderCodesForStyle, finderStyleOptions } from '../finder-adapter.js'
import type { Translator } from '../i18n/messages.js'
import type { Locale } from '../i18n/locales.js'
import {
  filterFinderShops,
  formatFinderDate,
  getPopulatedFinderRegions,
  isFinderMeta,
  isFinderRegionData,
  shopLabel,
  toSafeHttpsUrl,
  type FinderMeta,
  type FinderRegion,
  type FinderRegionData,
} from './finder-data.js'
import { createShopPopupContent } from './popup.js'

const dataRoot = `${import.meta.env.BASE_URL}ramen-map/data`
const defaultRegionCode = 'taichung'
const fallbackRegion: FinderRegion = {
  region: '台中市',
  regionCode: defaultRegionCode,
  shopCount: 0,
  dataPath: `${dataRoot}/${defaultRegionCode}.json`,
}

export interface FinderMapProps {
  readonly leadStyleId: string
  readonly heading: string
  readonly body: string
  readonly locale: Locale
  readonly t: Translator
  readonly initialMeta?: FinderMeta
  readonly initialRegionData?: FinderRegionData
  readonly interactiveMap?: boolean
}

async function fetchJson(path: string) {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`Unable to load ${path}`)
  return response.json() as Promise<unknown>
}

export function FinderMap({
  leadStyleId,
  heading,
  body,
  locale,
  t,
  initialMeta,
  initialRegionData,
  interactiveMap = import.meta.env.MODE !== 'test',
}: FinderMapProps) {
  const preloaded = Boolean(initialRegionData) || import.meta.env.MODE === 'test'
  const [meta, setMeta] = useState<FinderMeta | null>(initialMeta ?? null)
  const [regionCode, setRegionCode] = useState(initialRegionData?.regionCode ?? defaultRegionCode)
  const [regionData, setRegionData] = useState<FinderRegionData | null>(initialRegionData ?? null)
  const [styleId, setStyleId] = useState(leadStyleId)
  const [query, setQuery] = useState('')
  const [selectedShopId, setSelectedShopId] = useState(initialRegionData?.shops[0]?.shopId ?? '')
  const [loadError, setLoadError] = useState(false)
  const mapNodeRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markersRef = useRef<L.LayerGroup | null>(null)

  useEffect(() => {
    if (preloaded) return
    let ignore = false
    fetchJson(`${dataRoot}/meta.json`)
      .then((value) => {
        if (ignore) return
        if (!isFinderMeta(value)) throw new Error('Finder meta is invalid')
        setMeta(value)
        setLoadError(false)
      })
      .catch(() => {
        if (!ignore) setLoadError(true)
      })
    return () => {
      ignore = true
    }
  }, [preloaded])

  useEffect(() => {
    if (preloaded) return
    let ignore = false
    fetchJson(`${dataRoot}/${regionCode}.json`)
      .then((value) => {
        if (ignore) return
        if (!isFinderRegionData(value)) throw new Error('Finder region data is invalid')
        setRegionData(value)
        setSelectedShopId(value.shops[0]?.shopId ?? '')
      })
      .catch(() => {
        if (ignore) return
        setRegionData(null)
        setSelectedShopId('')
        setLoadError(true)
      })
    return () => {
      ignore = true
    }
  }, [preloaded, regionCode])

  const filteredShops = useMemo(() => filterFinderShops(
    regionData?.shops ?? [],
    styleId ? finderCodesForStyle(styleId) : [],
    query,
  ), [query, regionData, styleId])

  const selectedShop = filteredShops.find((shop) => shop.shopId === selectedShopId)
    ?? filteredShops[0]
  const selectedShopMapUrl = selectedShop ? toSafeHttpsUrl(selectedShop.mapUrl) : null
  const selectedShopWebsite = selectedShop ? toSafeHttpsUrl(selectedShop.website) : null
  const selectedStyle = finderStyleOptions.find((option) => option.styleId === styleId)
  const populatedRegions = getPopulatedFinderRegions(meta?.regions ?? [])
  const regionOptions = populatedRegions.length ? populatedRegions : [fallbackRegion]

  useEffect(() => {
    if (!interactiveMap || !mapNodeRef.current || mapRef.current) return
    const map = L.map(mapNodeRef.current)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map)
    mapRef.current = map
    markersRef.current = L.layerGroup().addTo(map)
    return () => {
      map.remove()
      mapRef.current = null
      markersRef.current = null
    }
  }, [interactiveMap])

  const selectedShopKey = selectedShop?.shopId
  useEffect(() => {
    const map = mapRef.current
    const layer = markersRef.current
    if (!interactiveMap || !map || !layer || !regionData) return
    layer.clearLayers()
    if (regionData.defaultMap) {
      map.setView(
        [regionData.defaultMap.lat, regionData.defaultMap.lng],
        regionData.defaultMap.zoom ?? 12,
      )
    }
    const bounds: L.LatLngTuple[] = []
    for (const shop of filteredShops) {
      if (typeof shop.lat !== 'number' || typeof shop.lng !== 'number') continue
      const selected = shop.shopId === selectedShopKey
      const marker = L.circleMarker([shop.lat, shop.lng], {
        radius: selected ? 8 : 6,
        color: '#8b3f1d',
        fillColor: selected ? '#c56a32' : '#fff6ea',
        fillOpacity: 0.92,
        weight: 2,
      }).bindPopup(createShopPopupContent(shop))
      marker.on('click', () => setSelectedShopId(shop.shopId))
      marker.addTo(layer)
      bounds.push([shop.lat, shop.lng])
    }
    if (bounds.length) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 14 })
    const frame = window.requestAnimationFrame(() => mapRef.current?.invalidateSize())
    return () => window.cancelAnimationFrame(frame)
  }, [filteredShops, interactiveMap, regionData, selectedShopKey])

  const changeRegion = (nextRegionCode: string) => {
    if (nextRegionCode === regionCode) return
    setRegionData(null)
    setLoadError(false)
    setRegionCode(nextRegionCode)
  }
  const opensInNewTab = (label: string) => t('app-opens-in-new-tab', { params: { label } })
  const date = (value: string) => formatFinderDate(value, locale)
  const statusMessage = loadError
    ? t('map-load-failed')
    : regionData ? t('map-no-shops') : t('map-loading')

  return (
    <section className="rl-finder-section" aria-labelledby="finder-title">
      <div className="rl-section-heading rl-section-heading--stacked">
        <p className="rl-eyebrow">{t('map-eyebrow')}</p>
        <h3 id="finder-title">{heading}</h3>
        <p>{body}</p>
      </div>

      <div className="rl-finder-controls">
        <label>
          <span>{t('map-region')}</span>
          <select value={regionCode} onChange={(event) => changeRegion(event.target.value)}>
            {regionOptions.map((region) => (
              <option key={region.regionCode} value={region.regionCode}>
                {region.shopCount > 0 ? `${region.region} (${region.shopCount})` : region.region}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t('map-style')}</span>
          <select value={styleId} onChange={(event) => setStyleId(event.target.value)}>
            <option value="">{t('map-all-styles')}</option>
            {finderStyleOptions.map((option) => (
              <option key={option.styleId} value={option.styleId}>{t(option.labelMessageId)}</option>
            ))}
          </select>
        </label>
        <label>
          <span>{t('map-search')}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('map-search')}
          />
        </label>
      </div>

      <div className="rl-finder-grid">
        <div className="rl-finder-frame">
          {interactiveMap
            ? <div ref={mapNodeRef} className="rl-finder-canvas" data-testid="finder-map-canvas" />
            : <p className="rl-finder-placeholder">{t('map-unavailable')}</p>}
        </div>

        <aside className="rl-finder-shop-panel">
          <div className="rl-finder-summary">
            <strong>{t('map-result-count', { params: { count: filteredShops.length } })}</strong>
            <span>
              {styleId && selectedStyle
                ? t('map-selected-style', { params: { style: t(selectedStyle.labelMessageId) } })
                : t('map-all-styles')}
            </span>
            {regionData
              ? <small>{t('map-data-note', { params: { date: date(regionData.updatedAt) } })}</small>
              : <small>{loadError ? t('map-load-failed') : t('map-loading')}</small>}
          </div>

          <div className="rl-finder-shop-list">
            {filteredShops.length ? filteredShops.map((shop) => {
              const selected = shop.shopId === selectedShop?.shopId
              return (
                <button
                  key={shop.shopId}
                  type="button"
                  className={`rl-finder-shop-card${selected ? ' rl-finder-shop-card--active' : ''}`}
                  aria-pressed={selected}
                  aria-controls="finder-shop-detail"
                  onClick={() => setSelectedShopId(shop.shopId)}
                >
                  <span className="rl-finder-shop-card__topline">
                    <strong>{shop.name}</strong>
                    <span>{shop.styleFamily}</span>
                  </span>
                  <span>{shopLabel(shop)}</span>
                  <span>{t('map-verified', { params: { date: date(shop.verifiedAt) } })}</span>
                  <span>
                    {shop.district ?? regionData?.region}
                    {shop.areaTag ? ` · ${shop.areaTag}` : ''}
                  </span>
                </button>
              )
            }) : <p className="rl-catalog-empty">{statusMessage}</p>}
          </div>
        </aside>
      </div>

      {selectedShop ? (
        <article id="finder-shop-detail" className="rl-finder-detail" aria-live="polite">
          <div>
            <h4>{selectedShop.name}</h4>
            <p>{shopLabel(selectedShop)}</p>
          </div>
          <div className="rl-finder-detail__facts">
            <span>{t('map-address')} {selectedShop.address}</span>
            <span>{t('map-verified', { params: { date: date(selectedShop.verifiedAt) } })}</span>
            <span>{selectedShop.openHours ?? t('map-check-official-hours')}</span>
          </div>
          <div className="rl-finder-detail__links">
            {selectedShopMapUrl ? (
              <a
                href={selectedShopMapUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={opensInNewTab(t('map-open-map'))}
              >
                {t('map-open-map')}
              </a>
            ) : null}
            {selectedShopWebsite ? (
              <a
                href={selectedShopWebsite}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={opensInNewTab(t('map-official-info'))}
              >
                {t('map-official-info')}
              </a>
            ) : null}
          </div>
        </article>
      ) : null}
    </section>
  )
}

export default FinderMap
