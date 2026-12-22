// Entry point for the hidden keyboard-piano page (keys-q4k8n.html). It is a
// separate page from the GoalOracle app on purpose: nothing from the app is
// imported here, so none of its auth, data or analytics code loads.
import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/manrope';
import PianoApp from './PianoApp';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PianoApp />
  </React.StrictMode>
);
