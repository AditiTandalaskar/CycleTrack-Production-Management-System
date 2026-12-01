import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client.ts';
import { CostRatesForm } from './CostRatesForm.tsx';
import type {
  AuditLogEntry,
  DowntimeReason,
  Job,
  JobOperationStandard,
  Machine,
  Operation,
  OperatorPermissionSummary,
  OwnerCorrectionLogRow,
  OwnerSplitAllocationRow,
  SupervisorOperatorMatrixRow,
  SupervisorPermissionSummary,
  SystemSettings,
  CostRateHistory,
} from '../types.ts';

interface OwnerOverviewPayload {
  machines: Machine[];
  jobs: Job[];
  operations: Operation[];
  job_operation_standards: JobOperationStandard[];
  downtime_reasons: DowntimeReason[];
  settings: SystemSettings;
  cost_rates: CostRateHistory;
  roles: Array<{ id: number; role_key: string; display_name: string; description: string }>;
  users: Array<{
    id: number;
    username: string;
    employee_code: string;
    full_name: string;
    role: string;
    role_display: string;
    is_active: number;
    created_at: string;
    must_change_password: number;
  }>;
  audit_logs: AuditLogEntry[];
  supervisor_summary: SupervisorPermissionSummary[];
  supervisor_operator_matrix: SupervisorOperatorMatrixRow[];
  operator_permission_summary: OperatorPermissionSummary[];
  correction_requests: OwnerCorrectionLogRow[];
  split_allocations: OwnerSplitAllocationRow[];
}

export type OwnerTab = 'permissions' | 'audit' | 'master' | 'users';

interface OwnerConsoleProps {
  activeTab: OwnerTab;
  onMetaUpdated: () => void;
}

export function AdminConsole({ activeTab, onMetaUpdated }: OwnerConsoleProps) {
  const [data, setData] = useState<OwnerOverviewPayload | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [permStatusFilter, setPermStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'COMPLETED' | 'REJECTED'>('ALL');

  // Settings form
  const [prodHours, setProdHours] = useState('8');
  const [shiftHours, setShiftHours] = useState('12');
  const [retentionMonths, setRetentionMonths] = useState('18');

  // Master Data forms
  const [newMachineCode, setNewMachineCode] = useState('');
  const [newMachineName, setNewMachineName] = useState('');
  const [newMachineType, setNewMachineType] = useState<'CNC' | 'VMC'>('CNC');

  const [newJobCode, setNewJobCode] = useState('');
  const [newPartName, setNewPartName] = useState('');
  const [newVehicleSegment, setNewVehicleSegment] = useState<'Two-Wheeler' | 'Three-Wheeler' | 'Shared'>('Two-Wheeler');

  const [newOpCode, setNewOpCode] = useState('');
  const [newOpName, setNewOpName] = useState('');
  const [newOpMachineType, setNewOpMachineType] = useState<'CNC' | 'VMC' | 'ANY'>('CNC');
  const [newOpCycle, setNewOpCycle] = useState('60');

  const [newReasonCode, setNewReasonCode] = useState('');
  const [newReasonName, setNewReasonName] = useState('');
  const [newReasonRequiresNote, setNewReasonRequiresNote] = useState(false);

  const [stdJobId, setStdJobId] = useState('');
  const [stdOpId, setStdOpId] = useState('');
  const [stdCycleSeconds, setStdCycleSeconds] = useState('60');

  // New User form
  const [newUsername, setNewUsername] = useState('');
  const [newEmpCode, setNewEmpCode] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('operator');
  const [newPassword, setNewPassword] = useState('');

  async function loadOwnerData() {
    try {
      const res = await apiRequest<OwnerOverviewPayload>('/api/owner/overview');
      setData(res);
      setProdHours(String(res.settings.productive_hours_per_shift));
      setShiftHours(String(res.settings.shift_duration_hours));
      setRetentionMonths(String(res.settings.retention_months));
      if (!stdJobId && res.jobs[0]) setStdJobId(String(res.jobs[0].id));
      if (!stdOpId && res.operations[0]) setStdOpId(String(res.operations[0].id));
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load owner oversight data.' });
    }
  }

  useEffect(() => {
    loadOwnerData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/owner/settings', {
        method: 'PUT',
        body: JSON.stringify({
          productive_hours_per_shift: Number(prodHours),
          shift_duration_hours: Number(shiftHours),
          retention_months: Number(retentionMonths),
        }),
      });
      setMessage({ type: 'success', text: res.message });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save settings.' });
    }
  }

  async function addMachine(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest('/api/owner/machines', {
        method: 'POST',
        body: JSON.stringify({
          machine_code: newMachineCode,
          machine_name: newMachineName,
          machine_type: newMachineType,
        }),
      });
      setNewMachineCode('');
      setNewMachineName('');
      setMessage({ type: 'success', text: 'Machine added.' });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add machine.' });
    }
  }

  async function addJob(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest('/api/owner/jobs', {
        method: 'POST',
        body: JSON.stringify({
          job_code: newJobCode,
          part_name: newPartName,
          vehicle_segment: newVehicleSegment,
        }),
      });
      setNewJobCode('');
      setNewPartName('');
      setMessage({ type: 'success', text: 'Job added.' });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add job.' });
    }
  }

  async function addOperation(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest('/api/owner/operations', {
        method: 'POST',
        body: JSON.stringify({
          operation_code: newOpCode,
          operation_name: newOpName,
          machine_type: newOpMachineType,
          default_cycle_seconds: Number(newOpCycle),
        }),
      });
      setNewOpCode('');
      setNewOpName('');
      setMessage({ type: 'success', text: 'Operation added.' });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add operation.' });
    }
  }

  async function addReason(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest('/api/owner/reasons', {
        method: 'POST',
        body: JSON.stringify({
          reason_code: newReasonCode,
          reason_name: newReasonName,
          requires_note: newReasonRequiresNote,
        }),
      });
      setNewReasonCode('');
      setNewReasonName('');
      setNewReasonRequiresNote(false);
      setMessage({ type: 'success', text: 'Downtime reason added.' });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add reason.' });
    }
  }

  async function saveJobOpStandard(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/owner/job-operations', {
        method: 'POST',
        body: JSON.stringify({
          job_id: Number(stdJobId),
          operation_id: Number(stdOpId),
          cycle_time_seconds: Number(stdCycleSeconds),
        }),
      });
      setMessage({ type: 'success', text: res.message });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save Job + Operation standard cycle time.',
      });
    }
  }

  async function toggleEntity(endpoint: string, id: number, currentlyActive: number) {
    setMessage(null);
    try {
      await apiRequest(`/api/owner/${endpoint}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: currentlyActive ? false : true }),
      });
      await loadOwnerData();
      onMetaUpdated();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to update item.' });
    }
  }

  async function handleResetPassword(e: FormEvent, userId: number, fullName: string) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest(`/api/owner/users/${userId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password: resetPassword }),
      });
      setResetUserId(null);
      setResetPassword('');
      setMessage({
        type: 'success',
        text: `New starting password set for ${fullName}. Share it privately; they must change it at their next sign-in.`,
      });
      await loadOwnerData();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to set the password.' });
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest('/api/owner/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          employee_code: newEmpCode,
          full_name: newFullName,
          role_key: newRoleKey,
          password: newPassword,
        }),
      });
      setNewUsername('');
      setNewEmpCode('');
      setNewFullName('');
      setNewPassword('');
      setMessage({ type: 'success', text: 'User account created. They must change the starting password at first sign-in.' });
      await loadOwnerData();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to create user.' });
    }
  }

  return (
    <div className="space-y-6">
      {message && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-xl border text-sm ${
            message.type === 'success'
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
          }`}
        >
          {message.text}
        </div>
      )}

      {activeTab === 'permissions' && data && (
        <div className="space-y-6">
          {/* Owner Summary Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
              <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">Total Correction Requests</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums">{data.correction_requests.length}</div>
              <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">All shift records</div>
            </div>
            <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
              <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">Edit Permissions Granted</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
                {data.correction_requests.filter((c) => c.status === 'APPROVED' || c.status === 'COMPLETED').length}
              </div>
              <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">
                {data.correction_requests.filter((c) => c.status === 'COMPLETED').length} completed ·{' '}
                {data.correction_requests.filter((c) => c.status === 'APPROVED').length} open
              </div>
            </div>
            <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
              <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">Pending Supervisor Review</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums">
                {data.correction_requests.filter((c) => c.status === 'PENDING').length}
              </div>
              <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">Awaiting decision</div>
            </div>
            <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
              <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">Rejected Requests</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums">
                {data.correction_requests.filter((c) => c.status === 'REJECTED').length}
              </div>
              <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">Remained locked</div>
            </div>
            <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
              <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">Split-Shift Allocations</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums">{data.split_allocations.length}</div>
              <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">Shared machine hours</div>
            </div>
          </div>

          {/* Supervisor Activity Summary & Supervisor-to-Operator Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                  Permissions & Allocations by Supervisor
                </h2>
                <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                  How many edit permissions each supervisor granted, rejected, and allocated.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                      <th className="py-2.5 px-4">Supervisor</th>
                      <th className="py-2.5 px-3 text-right">Granted</th>
                      <th className="py-2.5 px-3 text-right">Completed</th>
                      <th className="py-2.5 px-3 text-right">Rejected</th>
                      <th className="py-2.5 px-3 text-right">Reviewed</th>
                      <th className="py-2.5 px-4 text-right">Split Alloc.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                    {data.supervisor_summary.map((s) => (
                      <tr key={s.supervisor_id}>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[#0B1F3A] dark:text-white">{s.full_name}</div>
                          <div className="font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                            {s.employee_code} · {s.is_active ? 'Active' : 'Inactive'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
                          {s.permissions_granted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.completed_edits}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.rejected_count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.total_reviewed}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{s.allocations_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                  Supervisor → Operator Permission Breakdown
                </h2>
                <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                  Exact count of how many times each supervisor granted or rejected an edit for each operator.
                </p>
              </div>
              {data.supervisor_operator_matrix.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                  No supervisor reviews recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                        <th className="py-2.5 px-4">Supervisor</th>
                        <th className="py-2.5 px-3">Operator</th>
                        <th className="py-2.5 px-3 text-right">Granted</th>
                        <th className="py-2.5 px-3 text-right">Edit Used</th>
                        <th className="py-2.5 px-4 text-right">Rejected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                      {data.supervisor_operator_matrix.map((row) => (
                        <tr key={`${row.supervisor_id}_${row.operator_id}`}>
                          <td className="py-2.5 px-4 text-xs">
                            <div className="font-medium">{row.supervisor_name}</div>
                            <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">{row.supervisor_code}</div>
                          </td>
                          <td className="py-2.5 px-3 text-xs">
                            <div className="font-medium">{row.operator_name}</div>
                            <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">{row.operator_code}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
                            {row.permissions_granted}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.completed_edits}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.rejected_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Operator Correction Frequency Summary */}
          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Correction Requests by Operator ({data.operator_permission_summary.length})
              </h2>
            </div>
            {data.operator_permission_summary.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                No operator correction requests have been filed.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                      <th className="py-2.5 px-4">Operator</th>
                      <th className="py-2.5 px-3 text-right">Total Requests</th>
                      <th className="py-2.5 px-3 text-right">Pending</th>
                      <th className="py-2.5 px-3 text-right">Permissions Granted</th>
                      <th className="py-2.5 px-3 text-right">Edits Completed</th>
                      <th className="py-2.5 px-4 text-right">Rejected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                    {data.operator_permission_summary.map((op) => (
                      <tr key={op.operator_id}>
                        <td className="py-2.5 px-4 text-xs">
                          <span className="font-medium text-[#0B1F3A] dark:text-white">{op.full_name}</span>{' '}
                          <span className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">({op.employee_code})</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">{op.total_requests}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{op.pending_count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
                          {op.permissions_granted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{op.completed_edits}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{op.rejected_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Detailed Correction Request & Supervisor Decision Log */}
          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                  All Correction Requests & Supervisor Decisions
                </h2>
                <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                  Full record of every edit permission requested, who reviewed it, decision notes, and timestamps.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152]">
                {(['ALL', 'PENDING', 'APPROVED', 'COMPLETED', 'REJECTED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPermStatusFilter(st)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      permStatusFilter === st
                        ? 'bg-[#0284C7] text-white'
                        : 'text-[#3E5673] dark:text-[#B4C8E0] hover:text-[#0B1F3A] dark:hover:text-white'
                    }`}
                  >
                    {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
              {data.correction_requests
                .filter((c) => permStatusFilter === 'ALL' || c.status === permStatusFilter)
                .map((c) => (
                  <div key={c.id} className="p-5 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-sm text-[#0B1F3A] dark:text-white">
                        {c.requested_by_name} ({c.requested_by_code}) · {c.production_date} · {c.shift_code} ·{' '}
                        {c.machine_code}
                      </div>
                      <span className="font-mono font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                        {c.status}
                      </span>
                    </div>
                    <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                      {c.job_code} ({c.part_name}) · {c.operation_code} · Record #{c.record_id} (Target {c.target_quantity}, Good {c.good_actual_qty}, Rejected {c.rejected_qty})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152]">
                      <div>
                        <span className="font-semibold text-[#0B1F3A] dark:text-white">Operator Reason: </span>
                        <span>{c.request_reason}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-[#0B1F3A] dark:text-white">Proposed Change: </span>
                        <span>{c.proposed_changes_summary}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[#556F8C] dark:text-[#9FB8D6]">
                      <div>
                        {c.reviewed_by_name ? (
                          <span>
                            Reviewed by <strong className="text-[#0B1F3A] dark:text-white">{c.reviewed_by_name}</strong> ({c.reviewed_by_code}): {c.review_note}
                          </span>
                        ) : (
                          <span>Awaiting supervisor review</span>
                        )}
                      </div>
                      <div className="font-mono">
                        Requested: {c.requested_at}
                        {c.reviewed_at ? ` · Reviewed: ${c.reviewed_at}` : ''}
                        {c.completed_at ? ` · Edited: ${c.completed_at}` : ''}
                      </div>
                    </div>
                  </div>
                ))}
              {data.correction_requests.filter((c) => permStatusFilter === 'ALL' || c.status === permStatusFilter).length === 0 && (
                <div className="p-8 text-center text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                  No correction requests match this status filter.
                </div>
              )}
            </div>
          </section>

          {/* Split-Shift Allocations Granted by Supervisors */}
          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Split-Shift Hour Allocations ({data.split_allocations.length})
              </h2>
            </div>
            {data.split_allocations.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                No split-shift allocations recorded.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                      <th className="py-2.5 px-4">Date & Shift</th>
                      <th className="py-2.5 px-3">Machine</th>
                      <th className="py-2.5 px-3">Job & Operation</th>
                      <th className="py-2.5 px-3 text-right">Hours</th>
                      <th className="py-2.5 px-3">Allocated By</th>
                      <th className="py-2.5 px-4">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                    {data.split_allocations.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                          {a.production_date} · {a.shift_code}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs">{a.machine_code}</td>
                        <td className="py-2.5 px-3 text-xs">
                          <div className="font-medium">{a.part_name}</div>
                          <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                            {a.job_code} · {a.operation_code}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {a.allocated_hours} hr
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          {a.allocated_by_name}
                          {a.allocated_by_code ? ` (${a.allocated_by_code})` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#556F8C] dark:text-[#9FB8D6]">{a.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'master' && data && (
        <div className="space-y-6">
          {/* System Settings */}
          <form
            onSubmit={handleSaveSettings}
            className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4"
          >
            <div>
              <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                Shift & Target Calculation Settings
              </h2>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                Configure default productive hours (used in Target Quantity calculations), shift window duration, and local retention policy.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs font-medium mb-1">Productive Hours / Shift</label>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={24}
                  required
                  value={prodHours}
                  onChange={(e) => setProdHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Shift Duration (Hours)</label>
                <input
                  type="number"
                  step="0.5"
                  min={1}
                  max={24}
                  required
                  value={shiftHours}
                  onChange={(e) => setShiftHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Retention Window (Months)</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  required
                  value={retentionMonths}
                  onChange={(e) => setRetentionMonths(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
              >
                Save Settings
              </button>
            </div>
          </form>

          <CostRatesForm
            jobs={data.jobs}
            history={data.cost_rates}
            onSaved={async (text) => {
              setMessage({ type: 'success', text });
              await loadOwnerData();
            }}
            onError={(text) => setMessage({ type: 'error', text })}
          />

          {/* Machines & Jobs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
              <h3 className="text-base font-bold">Machines ({data.machines.length})</h3>
              <form onSubmit={addMachine} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (CNC-12)"
                  value={newMachineCode}
                  onChange={(e) => setNewMachineCode(e.target.value)}
                  className="col-span-3 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Machine Name"
                  value={newMachineName}
                  onChange={(e) => setNewMachineName(e.target.value)}
                  className="col-span-5 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <select
                  value={newMachineType}
                  onChange={(e) => setNewMachineType(e.target.value as 'CNC' | 'VMC')}
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                >
                  <option value="CNC">CNC</option>
                  <option value="VMC">VMC</option>
                </select>
                <button
                  type="submit"
                  className="col-span-2 px-2.5 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-semibold"
                >
                  Add
                </button>
              </form>
              <div className="max-h-64 overflow-y-auto divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
                {data.machines.map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold">{m.machine_code}</span> · {m.machine_type} · {m.machine_name}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleEntity('machines', m.id, m.is_active)}
                      className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                    >
                      {m.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
              <h3 className="text-base font-bold">Jobs / Parts ({data.jobs.length})</h3>
              <form onSubmit={addJob} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (JOB-2W-04)"
                  value={newJobCode}
                  onChange={(e) => setNewJobCode(e.target.value)}
                  className="col-span-3 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Part Name"
                  value={newPartName}
                  onChange={(e) => setNewPartName(e.target.value)}
                  className="col-span-4 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <select
                  value={newVehicleSegment}
                  onChange={(e) =>
                    setNewVehicleSegment(e.target.value as 'Two-Wheeler' | 'Three-Wheeler' | 'Shared')
                  }
                  className="col-span-3 px-2 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                >
                  <option value="Two-Wheeler">2-Wheeler</option>
                  <option value="Three-Wheeler">3-Wheeler</option>
                  <option value="Shared">Shared</option>
                </select>
                <button
                  type="submit"
                  className="col-span-2 px-2.5 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-semibold"
                >
                  Add
                </button>
              </form>
              <div className="max-h-64 overflow-y-auto divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
                {data.jobs.map((j) => (
                  <div key={j.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold">{j.job_code}</span> · {j.part_name} ({j.vehicle_segment})
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleEntity('jobs', j.id, j.is_active)}
                      className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                    >
                      {j.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Operations & Downtime Reasons */}
            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
              <h3 className="text-base font-bold">Operations ({data.operations.length})</h3>
              <form onSubmit={addOperation} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  placeholder="OP-40"
                  value={newOpCode}
                  onChange={(e) => setNewOpCode(e.target.value)}
                  className="col-span-2 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Operation Description"
                  value={newOpName}
                  onChange={(e) => setNewOpName(e.target.value)}
                  className="col-span-4 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <select
                  value={newOpMachineType}
                  onChange={(e) => setNewOpMachineType(e.target.value as 'CNC' | 'VMC' | 'ANY')}
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                >
                  <option value="CNC">CNC</option>
                  <option value="VMC">VMC</option>
                  <option value="ANY">Any</option>
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  placeholder="Cycle (s)"
                  value={newOpCycle}
                  onChange={(e) => setNewOpCycle(e.target.value)}
                  className="col-span-2 px-2 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                />
                <button
                  type="submit"
                  className="col-span-2 px-2.5 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-semibold"
                >
                  Add
                </button>
              </form>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
                {data.operations.map((o) => (
                  <div key={o.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold">{o.operation_code}</span> · {o.machine_type} · {o.operation_name} ({o.default_cycle_seconds}s)
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleEntity('operations', o.id, o.is_active)}
                      className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                    >
                      {o.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
              <h3 className="text-base font-bold">Downtime Reasons ({data.downtime_reasons.length})</h3>
              <form onSubmit={addReason} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  required
                  placeholder="CODE"
                  value={newReasonCode}
                  onChange={(e) => setNewReasonCode(e.target.value)}
                  className="col-span-3 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Reason Name"
                  value={newReasonName}
                  onChange={(e) => setNewReasonName(e.target.value)}
                  className="col-span-5 px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                />
                <label className="col-span-2 flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={newReasonRequiresNote}
                    onChange={(e) => setNewReasonRequiresNote(e.target.checked)}
                  />
                  <span>Note req.</span>
                </label>
                <button
                  type="submit"
                  className="col-span-2 px-2.5 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-semibold"
                >
                  Add
                </button>
              </form>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
                {data.downtime_reasons.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold">{r.reason_code}</span> · {r.reason_name}{' '}
                      {r.requires_note ? '(Note required)' : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleEntity('reasons', r.id, r.is_active)}
                      className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                    >
                      {r.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Standard Cycle Times (Job + Operation) */}
          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold">
                Standard Cycle Times by Job + Operation ({data.job_operation_standards.length})
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                When configured, operators see the locked standard cycle time automatically upon selecting the Job and Operation.
              </p>
            </div>
            <form onSubmit={saveJobOpStandard} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium mb-1">Job / Part</label>
                <select
                  value={stdJobId}
                  onChange={(e) => setStdJobId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                >
                  {data.jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.job_code} — {j.part_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium mb-1">Operation</label>
                <select
                  value={stdOpId}
                  onChange={(e) => setStdOpId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                >
                  {data.operations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} — {o.operation_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Cycle Time (s/part)</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={stdCycleSeconds}
                  onChange={(e) => setStdCycleSeconds(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                >
                  Save Standard
                </button>
              </div>
            </form>

            <div className="max-h-60 overflow-y-auto divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
              {data.job_operation_standards.map((s) => (
                <div key={s.id} className="py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-semibold">{s.job_code}</span> · {s.part_name} ·{' '}
                    <span className="font-mono font-semibold">
                      {s.operation_code} ({s.operation_machine_type ?? 'CNC'})
                    </span>{' '}
                    →{' '}
                    <span className="font-mono font-bold text-[#0284C7] dark:text-[#38BDF8]">
                      {s.cycle_time_seconds}s ({(s.cycle_time_seconds / 60).toFixed(2)} min)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleEntity('job-operations', s.id, s.is_active)}
                    className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    {s.is_active ? 'Active' : 'Inactive'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'users' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateUser}
            className="lg:col-span-4 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-3"
          >
            <h2 className="text-lg font-bold">Create User Account</h2>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              Every operator and staff member must have an individual login. Passwords are hashed before saving.
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">Username</label>
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="e.g. op15"
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Employee Code</label>
              <input
                type="text"
                required
                value={newEmpCode}
                onChange={(e) => setNewEmpCode(e.target.value)}
                placeholder="e.g. EMP-115"
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Full Name</label>
              <input
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Role</label>
              <select
                value={newRoleKey}
                onChange={(e) => setNewRoleKey(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              >
                {data.roles.map((r) => (
                  <option key={r.role_key} value={r.role_key}>
                    {r.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Starting Password (8+ characters, letters and numbers)</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
            >
              Create Account
            </button>
          </form>

          <section className="lg:col-span-8 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold">Configured Accounts ({data.users.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-3">Username</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Created</th>
                    <th className="py-2.5 px-3">Password</th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 px-4">
                        <div className="font-medium">{u.full_name}</div>
                        <div className="font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">{u.employee_code}</div>
                      </td>
                      <td className="py-2 px-3 font-mono text-xs">{u.username}</td>
                      <td className="py-2 px-3 text-xs">{u.role_display}</td>
                      <td className="py-2 px-3 font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                        {String(u.created_at).slice(0, 10)}
                      </td>
                      <td className="py-2 px-3 text-xs">
                        {resetUserId === u.id ? (
                          <form onSubmit={(e) => handleResetPassword(e, u.id, u.full_name)} className="flex items-center gap-1.5">
                            <input
                              type="password"
                              required
                              minLength={8}
                              autoFocus
                              value={resetPassword}
                              onChange={(e) => setResetPassword(e.target.value)}
                              placeholder="New starting password"
                              aria-label={`New starting password for ${u.full_name}`}
                              className="w-40 px-2 py-1 rounded-md border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                            />
                            <button type="submit" className="px-2 py-1 rounded-md bg-[#0284C7] text-white font-semibold">
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(null);
                                setResetPassword('');
                              }}
                              className="px-2 py-1 rounded-md border border-[#DCE7F3] dark:border-[#1E3A5F]"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center gap-2">
                            {u.must_change_password ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-medium">
                                Starting password
                              </span>
                            ) : (
                              <span className="text-[#556F8C] dark:text-[#9FB8D6]">Own password set</span>
                            )}
                            {u.role !== 'owner' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserId(u.id);
                                  setResetPassword('');
                                }}
                                className="font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                                title="Set a new starting password (for a forgotten password)"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleEntity('users', u.id, u.is_active)}
                          className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                        >
                          {u.is_active ? 'Active' : 'Deactivated'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'audit' && data && (
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h2 className="text-lg font-bold">Activity & Immutable Audit Trail (Latest 150 Events)</h2>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              Records all shift submissions, correction requests, supervisor approvals/rejections, operator resubmissions, owner edits, and configuration updates.
            </p>
          </div>
          <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {data.audit_logs.map((log) => (
              <div key={log.id} className="p-4 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#0B1F3A] dark:text-white">
                    #{log.id} · {log.action} · {log.entity_type} #{log.entity_id}
                  </span>
                  <span className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                    {log.actor_name} ({log.actor_role}) · {log.created_at}
                  </span>
                </div>
                {log.reason && (
                  <div className="text-[#3E5673] dark:text-[#B4C8E0]">Reason: {log.reason}</div>
                )}
                {(log.before_json || log.after_json) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                    {log.before_json && (
                      <div className="p-2 rounded bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] overflow-x-auto">
                        <div className="font-semibold mb-0.5">Before:</div>
                        {log.before_json}
                      </div>
                    )}
                    {log.after_json && (
                      <div className="p-2 rounded bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] overflow-x-auto">
                        <div className="font-semibold mb-0.5">After:</div>
                        {log.after_json}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
