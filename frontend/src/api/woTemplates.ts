import api from './axios';

export interface WorkOrderTemplate {
  id: string;
  name: string;
  title: string;
  description: string | null;
  priority: 'URGENTE' | 'NORMAL' | 'BAJO';
  maintenance_type: 'SERVICIO' | 'PREVENTIVO' | 'CORRECTIVO';
  category_id: string | null;
  zone_id: string | null;
  asset_id: string | null;
  estimated_hours: number | null;
  tasks: string[];
  created_by_id: string | null;
  created_by_name: string | null;
  created_at: string;
}

export type WorkOrderTemplateInput = Omit<WorkOrderTemplate, 'id' | 'created_by_id' | 'created_by_name' | 'created_at'>;

export const getWorkOrderTemplates = async (): Promise<WorkOrderTemplate[]> =>
  (await api.get('/work-order-templates')).data;

export const createWorkOrderTemplate = async (input: WorkOrderTemplateInput): Promise<WorkOrderTemplate> =>
  (await api.post('/work-order-templates', input)).data;

export const deleteWorkOrderTemplate = async (id: string): Promise<void> => {
  await api.delete(`/work-order-templates/${id}`);
};
