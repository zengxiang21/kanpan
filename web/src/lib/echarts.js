// 按需引入 ECharts（只打包全站实际用到的折线/柱状/网格/提示/图例/缩放/标线/标点/标域/坐标轴指示器），
// 体积由整包 ~1.13MB (378KB gzip) 降至 ~500KB (~160KB gzip)，大幅加速手机 4G/Tailscale 首次打开国家队ETF等图表页。
import * as echarts from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  AxisPointerComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  AxisPointerComponent,
  CanvasRenderer,
]);

export default echarts;
export * from 'echarts/core';
