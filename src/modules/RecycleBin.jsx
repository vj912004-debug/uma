import React from 'react';
import { useAppContext } from '../context/AppContext';
import ExportButton from '../components/ExportButton';

const RecycleBin = () => {
  const { data, restoreItem, hardDeleteItem } = useAppContext();

  // Find all items with isDeleted: true across all modules
  const getDeletedItems = () => {
    const deleted = [];
    Object.keys(data).forEach(module => {
      if (Array.isArray(data[module])) {
        data[module].forEach(item => {
          if (item.isDeleted) {
            deleted.push({ ...item, _module: module });
          }
        });
      }
    });
    return deleted.sort((a, b) => new Date(b.deletedAt || 0) - new Date(a.deletedAt || 0));
  };

  const deletedItems = getDeletedItems();

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Recycle Bin</h1>
          <p className="eway-header-sub">View and restore deleted records across all modules.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={deletedItems.map((item) => ({
              deletedAt: item.deletedAt ? new Date(item.deletedAt).toLocaleString() : '',
              module: item._module,
              record: item.name || item.partyName || item.productName || item.batchNo || item.id
            }))}
            columns={[
              { label: 'Deleted At', key: 'deletedAt' },
              { label: 'Module', key: 'module' },
              { label: 'Record ID / Name', key: 'record' }
            ]}
            filename="Recycle_Bin"
            title="Recycle Bin"
          />
        </div>
      </header>
      <div className="eway-table-card">
        <h3 className="eway-table-title">Deleted Records ({deletedItems.length})</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '56px', textAlign: 'center' }}>Sr. No.</th>
                <th>Deleted At</th>
                <th>Module</th>
                <th>Record ID / Name</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {deletedItems.length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>Recycle bin is empty.</td></tr>
              ) : (
                deletedItems.map((item, idx) => (
                  <tr key={item.id}>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{idx + 1}</td>
                    <td>{item.deletedAt ? new Date(item.deletedAt).toLocaleString() : 'N/A'}</td>
                    <td style={{ textTransform: 'capitalize', fontWeight: 600 }}>{item._module}</td>
                    <td style={{ fontWeight: 600 }}>{item.name || item.partyName || item.productName || item.batchNo || item.id}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                        <button type="button" className="btn qtn-section-toggle" onClick={() => restoreItem(item._module, item.id)}>
                          Restore
                        </button>
                        <button type="button" className="btn" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }} onClick={() => {
                          if (window.confirm("Permanently delete this record? This action cannot be undone.")) {
                            hardDeleteItem(item._module, item.id);
                          }
                        }}>
                          Permanent Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default RecycleBin;
