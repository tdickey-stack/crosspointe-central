import './scoreboard.css';
import {mountBoard} from '../board.jsx';
import {measures} from '../reporting.mjs';

const message = document.getElementById('message');
const query = location.search;
document.getElementById('back').href = '/' + query;
try {
  const response = await fetch('/api/overview'+query);
  if (!response.ok) throw Error();
  const {week,observations} = await response.json();
  if (week.totals) {
    message.textContent = 'Fictional week of ' + week.sunday + ' · ' + week.minimumMinutes + ' minute minimum · No data published';
    mountBoard(document.getElementById('board'),measures)(observations,week.days[6].date);
  } else {
    message.textContent = 'Weekly counts withheld because a reading is missing. Return to the dashboard to restore it.';
  }
} catch { message.textContent='The sample report is unavailable. Check the service and reload.'; }
