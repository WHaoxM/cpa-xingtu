import type { RouteRecordRaw } from 'vue-router'
import AppLayout from '@/app/layouts/AppLayout.vue'
import { UserRole } from '@/types'

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'landing',
    component: () => import('@/pages/entry/LandingView.vue'),
    meta: { title: '职导星图', public: true },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('@/pages/account/LoginView.vue'),
    meta: { title: '登录', public: true },
  },
  {
    path: '/app',
    component: AppLayout,
    meta: { requiresAuth: true },
    redirect: '/app/dashboard',
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('@/pages/home/HomeCenter.vue'),
        meta: { title: '首页', requiresAuth: true, immersive: true, keepTopNav: true },
      },
      {
        path: 'student/learning',
        name: 'student-learning',
        component: () => import('@/pages/growth/skill-development/LearningCenter.vue'),
        meta: { title: '技能提升', requiresAuth: true, roles: [UserRole.STUDENT] },
      },
      {
        path: 'student/ai-assistant',
        name: 'student-ai-assistant',
        component: () => import('@/pages/assistant/HarnessWorkbenchHost.vue'),
        meta: {
          title: 'AI 助手', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true,
          retainWorkbenchDocument: true,
        },
      },
      {
        path: 'student/roles',
        name: 'student-roles',
        component: () => import('@/pages/assistant/RoleSelectorView.vue'),
        meta: { title: '专家角色', requiresAuth: true, roles: [UserRole.STUDENT] },
      },
      {
        path: 'student/roles/:roleId',
        name: 'student-role-chat',
        component: () => import('@/pages/assistant/RoleChatView.vue'),
        meta: { title: '专家对话', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/my-reports',
        name: 'student-my-reports',
        component: () => import('@/pages/outcomes/reports/MyReports.vue'),
        meta: { title: '我的报告', requiresAuth: true, roles: [UserRole.STUDENT] },
      },
      {
        path: 'student/career',
        name: 'student-career',
        redirect: '/app/dashboard',
      },
      {
        path: 'student/career-analysis',
        name: 'student-career-analysis',
        component: () => import('@/pages/explore/career-analysis/CareerAnalysis.vue'),
        meta: { title: '职业分析', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/job-catalog',
        name: 'student-job-catalog',
        component: () => import('@/pages/explore/job-exploration/JobCatalog.vue'),
        meta: { title: '岗位目录', requiresAuth: true, roles: [UserRole.STUDENT] },
      },
      {
        path: 'student/career-navigation',
        name: 'student-career-navigation',
        component: () => import('@/pages/explore/career-navigation/CareerNavigation.vue'),
        meta: { title: '职途导航', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/career-portrait',
        name: 'student-career-portrait',
        component: () => import('@/pages/explore/career-navigation/PortraitPage.vue'),
        meta: { title: '个人能力画像', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/resume-builder',
        name: 'student-resume-builder',
        component: () => import('@/pages/outcomes/resume/ResumeBuilder.vue'),
        meta: { title: '快速制作简历', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/career-report',
        name: 'student-career-report',
        component: () => import('@/pages/outcomes/reports/CareerReport.vue'),
        meta: { title: '职业生涯发展报告', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/career-ability',
        name: 'career-ability',
        component: () => import('@/pages/growth/self-assessment/CareerAbilityShell.vue'),
        meta: { title: '职业能力图谱', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/course-system',
        name: 'course-system',
        component: () => import('@/pages/growth/skill-graph/CourseSystemGraph.vue'),
        meta: { title: '课程体系', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'student/skill-graph',
        name: 'student-skill-graph',
        component: () => import('@/pages/growth/skill-graph/CourseSystemGraph.vue'),
        meta: { title: '技能图谱', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true, keepTopNav: true },
      },
      {
        path: 'student/career-ability/graph',
        name: 'career-ability-graph',
        redirect: to => ({ name: 'career-ability', query: to.query }),
      },
      {
        path: 'student/career-ability/dual',
        name: 'career-ability-dual',
        redirect: to => ({ name: 'career-ability', query: to.query }),
      },
      {
        path: 'student/career-ability/workspace',
        name: 'career-ability-workspace',
        redirect: to => ({ name: 'career-ability', query: to.query }),
      },
      {
        path: 'student/career-ability-graph',
        name: 'student-career-ability-graph',
        redirect: to => ({ name: 'career-ability', query: to.query }),
      },
      {
        path: 'student/favorites',
        name: 'student-favorites',
        component: () => import('@/pages/outcomes/saved-jobs/Favorites.vue'),
        meta: { title: '心仪岗位', requiresAuth: true, roles: [UserRole.STUDENT], immersive: true },
      },
      {
        path: 'admin/job-dataset',
        name: 'admin-job-dataset',
        component: () => import('@/pages/admin/JobDataset.vue'),
        meta: { title: '岗位管理中心', requiresAuth: true, role: UserRole.ADMIN },
      },
      {
        path: 'admin/knowledge-base',
        name: 'admin-knowledge-base',
        component: () => import('@/pages/admin/KnowledgeBase.vue'),
        meta: { title: '知识库维护', requiresAuth: true, role: UserRole.ADMIN },
      },
      {
        path: 'admin/harness-extensions',
        name: 'admin-harness-extensions',
        component: () => import('@/pages/admin/HarnessExtensions.vue'),
        meta: { title: '工作台扩展', requiresAuth: true, role: UserRole.ADMIN },
      },
      {
        path: 'courses',
        name: 'courses',
        redirect: '/app/student/learning',
        meta: { title: '技能课程库', requiresAuth: true },
      },
      {
        path: 'exams',
        name: 'exams',
        component: () => import('@/pages/course/ExamsView.vue'),
        meta: { title: '技能自评', requiresAuth: true },
      },
      {
        path: 'messages',
        name: 'messages',
        component: () => import('@/pages/course/MessagesView.vue'),
        meta: { title: '消息', requiresAuth: true },
      },
      {
        path: 'profile',
        name: 'profile',
        component: () => import('@/pages/account/ProfileView.vue'),
        meta: { title: '个人中心', requiresAuth: true },
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/pages/entry/NotFoundView.vue'),
    meta: { title: '页面未找到', public: true },
  },
]
