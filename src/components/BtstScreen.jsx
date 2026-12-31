import { useCallback, useState } from 'react';
import BtstPage from './BtstPage.jsx';
import useJStatus from '../hooks/useJStatus.js';
import { practiceCall } from '../services/serverPractice.js';

const fetcher = (url, init) => fetch(url, init);

// The BTST tab. Practice only; its trades are kept on the server apart from Positions and the Journal.
export default function BtstScreen() {
  const { btst, problem, sell, refresh } = useJStatus();
  const [message, setMessage] = useState('');
  const setLots = useCallback(async value => {
    setMessage('');
    try { await practiceCall(fetcher, 'practice-settings', { settings: { btstLots: value } }); }
    catch (failure) { setMessage('Lots not saved. ' + failure.message); }
    void refresh();
  }, [refresh]);
  const notice = !btst ? (problem || 'Waiting for the server’s practice status. If your server has not had the BTST update yet, that is expected.') : message || btst.problem;
  return <BtstPage nifty={btst?.nifty} expiry={btst?.expiry} lots={btst?.lots || 1} lotSize={btst?.lotSize} marks={btst?.marks || {}} open={btst?.open || []} canTrade={btst?.canTrade !== false} history={btst?.history || []}
    message={notice ? String(notice) : ''} onLots={setLots} onSell={sell} />;
}
