import StationFinder from './StationFinder.jsx'
import GoGoDukStationMap from './GoGoDukStationMap.jsx'
import { getStationDetail, searchStations } from './lib/stationsApi.js'
import * as reservationApi from './lib/reservationsApi.js'

export default function App() {
  return (
    <StationFinder
      MapView={GoGoDukStationMap}
      searchStations={searchStations}
      getStationDetail={getStationDetail}
      reservationApi={reservationApi}
    />
  )
}
