import React from 'react';
import {createRoot} from 'react-dom/client';
import '../../src/reporting/workspace.css';
import Scoreboard from '../../src/reporting/Scoreboard.jsx';
import "./pilot.css";

// Use the real read-only player and coach. No staff login or persistence client.
export function mountBoard(element, metrics) {
  const root = createRoot(element);
  const featured = metrics.map(metric => ({...metric, featured: true}));
  return (observations, date) => {
    root.render(<Scoreboard metrics={featured} selectedDate={date} today={date}
      observations={observations} access={{scoreboardView: true}} />);
  };
}
