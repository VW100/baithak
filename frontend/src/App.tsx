import { useEffect } from 'react'
import { navigate, useRoute } from './lib/router'
import Landing from './pages/Landing'
import Planner from './pages/Planner'
import FindSeat from './pages/FindSeat'
import PrintCards from './pages/PrintCards'
import Ushers from './pages/Ushers'
import NewWedding from './pages/NewWedding'
import SendTables from './pages/SendTables'
import ControlRoom from './pages/ControlRoom'
import Logo from './components/Logo'

export default function App() {
  const route = useRoute()
  useEffect(() => {
    document.body.dataset.route = route.name
    window.scrollTo(0, 0)
  }, [route.name])
  switch (route.name) {
    case 'landing': return <Landing />
    case 'planner': return <Planner key={route.id} id={route.id} />
    case 'seat': return <FindSeat id={route.id} />
    case 'print': return <PrintCards key={route.sheet} id={route.id} sheet={route.sheet} />
    case 'ushers': return <Ushers id={route.id} />
    case 'new': return <NewWedding />
    case 'send': return <SendTables id={route.id} />
    case 'live': return <ControlRoom id={route.id} />
    default:
      return (
        <div className="center-page">
          <Logo size={40} />
          <h2>Wrong turn at the mandap</h2>
          <p className="muted">That page doesn't exist.</p>
          <button className="btn" onClick={() => navigate('/')}>Go home</button>
        </div>
      )
  }
}
