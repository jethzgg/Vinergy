import StationFinder from './StationFinder.jsx'
import StationMap from './StationMap.jsx'
import OfflineBanner from './components/OfflineBanner.jsx'
import { getStationDetail, searchStations } from './lib/stationsApi.js'
import * as reservationApi from './lib/reservationsApi.js'

export default function App() {
  return (
    <StationFinder
      MapView={StationMap}
      searchStations={searchStations}
      getStationDetail={getStationDetail}
      reservationApi={reservationApi}
    >
      <OfflineBanner />
    </StationFinder>
  )
}
