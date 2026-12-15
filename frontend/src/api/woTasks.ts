import api from './axios';

export type WorkOrderTaskStatus = 'PENDIENTE' | 'HECHO' | 'NO_APLICA';

export interface WorkOrderTask {
  id: string;
  order: number;
  text: string;
  status: WorkOrderTaskStatus;
  done_at: string | null;
  done_by: { id: string; name: string } | null;
}

export const getWorkOrderTasks = async (workOrderId: string): Promise<WorkOrderTask[]> =>
  (await api.get(`/work-orders/${workOrderId}/tasks`)).data;

export const updateWorkOrderTask = async (workOrderId: string, taskId: string, status: WorkOrderTaskStatus): Promise<WorkOrderTask> =>
  (await api.patch(`/work-orders/${workOrderId}/tasks/${taskId}`, { status })).data;
