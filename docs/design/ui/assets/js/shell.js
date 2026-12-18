/* ============================================================
   辰光 Agent — Protected-area shell (sidebar + topbar)
   Every page calls CgShell.init('dashboard') to render the common
   chrome so navigation stays consistent across the prototype.
   Load after app.js.
   ============================================================ */
(function () {
  'use strict';

  var ICON = {
    dashboard: 'i-grid',
    agents: 'i-bot',
    models: 'i-cube',
    providers: 'i-layers',
    prompts: 'i-chat',
    knowledge: 'i-book',
    tools: 'i-tool',
    'agent-detail': 'i-bot',
    'agent-create': 'i-bot',
    'agent-test': 'i-bot',
    'agent-versions': 'i-bot',
    'agent-monitor': 'i-bot',
    'kb-detail': 'i-book',
    conversations: 'i-history',
    'conversation-detail': 'i-history',
    analytics: 'i-chart',
    'analytics-costs': 'i-chart',
    'analytics-eval': 'i-chart',
    users: 'i-users',
    roles: 'i-shield',
    permissions: 'i-lock',
    'api-keys': 'i-key',
    audit: 'i-file',
    alerts: 'i-bell',
    settings: 'i-gear',
    profile: 'i-users'
  };

  var SHELL = {
    '/': { key: 'dashboard', section: 'platform', label: '工作台', group: '平台功能' },
    '/agents': { key: 'agents', section: 'platform', label: 'Agent管理', group: '平台功能' },
    '/models': { key: 'models', section: 'platform', label: '模型管理', group: '平台功能' },
    '/prompts': { key: 'prompts', section: 'platform', label: 'Prompt管理', group: '平台功能' },
    '/knowledge': { key: 'knowledge', section: 'platform', label: '知识库', group: '平台功能' },
    '/tools': { key: 'tools', section: 'platform', label: '工具管理', group: '平台功能' },
    '/conversations': { key: 'conversations', section: 'platform', label: '对话日志', group: '平台功能' },
    '/analytics': { key: 'analytics', section: 'platform', label: '数据统计', group: '平台功能' },

    '/system/users': { key: 'users', section: 'system', label: '用户管理', group: '系统管理' },
    '/system/roles': { key: 'roles', section: 'system', label: '角色管理', group: '系统管理' },
    '/system/permissions': { key: 'permissions', section: 'system', label: '权限管理', group: '系统管理' },
    '/system/api-keys': { key: 'api-keys', section: 'system', label: 'API密钥', group: '系统管理' },
    '/system/audit': { key: 'audit', section: 'system', label: '审计日志', group: '系统管理' },
    '/system/alerts': { key: 'alerts', section: 'system', label: '告警规则', group: '系统管理' },
    '/system/settings': { key: 'settings', section: 'system', label: '系统配置', group: '系统管理' }
  };

  function logoMark() {
    return (
      '<span class="brand-mark" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none">' +
      '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke="#fff" stroke-width="1.2" opacity=".65"/>' +
      '<circle cx="12" cy="12" r="2.1" fill="#fff"/>' +
      '</svg></span>'
    );
  }

  function navLink(href, item, activeKey) {
    var active = item.key === activeKey;
    return (
      '<a class="nav-item' + (active ? ' is-active' : '') + '" href="' + href + '"' +
      (active ? ' aria-current="page"' : '') + '>' +
      '<span class="i ' + ICON[item.key] + '"></span>' +
      '<span>' + item.label + '</span>' +
      (item.count ? '<span class="nav-count">' + item.count + '</span>' : '') +
      '</a>'
    );
  }

  function buildSidebar(activeKey) {
    var platform = [
      ['/', SHELL['/']],
      ['agents.html', SHELL['/agents']],
      ['models.html', SHELL['/models']],
      ['prompts.html', SHELL['/prompts']],
      ['knowledge.html', SHELL['/knowledge']],
      ['tools.html', SHELL['/tools']],
      ['conversations.html', SHELL['/conversations']],
      ['analytics.html', SHELL['/analytics']]
    ];
    var system = [
      ['system-users.html', SHELL['/system/users']],
      ['system-roles.html', SHELL['/system/roles']],
      ['system-permissions.html', SHELL['/system/permissions']],
      ['system-apikeys.html', SHELL['/system/api-keys']],
      ['system-audit.html', SHELL['/system/audit']],
      ['system-alerts.html', SHELL['/system/alerts']],
      ['system-settings.html', SHELL['/system/settings']]
    ];

    var systemActive = system.some(function (p) { return p[1].key === activeKey; });

    return (
      '<aside class="sidebar" aria-label="主导航">' +
        '<a class="brand" href="index.html">' +
          logoMark() +
          '<span><span class="brand-name">辰光 Agent</span><span class="brand-sub">Enterprise Platform</span></span>' +
        '</a>' +
        '<nav class="nav">' +
          '<div class="nav-group">平台功能</div>' +
          platform.map(function (p) { return navLink(p[0], p[1], activeKey); }).join('') +
          '<div class="nav-group">系统设置</div>' +
          '<button class="nav-item nav-toggle" type="button" aria-expanded="' + (systemActive ? 'true' : 'false') + '" aria-controls="nav-system">' +
            '<span class="i i-sliders"></span><span>系统管理</span>' +
            '<span class="i i-chev i-chev-right"></span>' +
          '</button>' +
          '<div class="nav-sub' + (systemActive ? ' is-open' : '') + '" id="nav-system">' +
            system.map(function (p) { return navLink(p[0], p[1], activeKey); }).join('') +
          '</div>' +
        '</nav>' +
        '<div class="sidebar-foot">' +
          '<a class="side-user" href="profile.html">' +
            '<span class="avatar" aria-hidden="true">AD</span>' +
            '<span class="side-user-meta"><span class="side-user-name">admin</span><span class="side-user-role">超级管理员 · 全部权限</span></span>' +
            '<span class="i i-gear"></span>' +
          '</a>' +
        '</div>' +
      '</aside>'
    );
  }

  function buildTopbar(crumbs) {
    var parts = crumbs.map(function (c, i) {
      var isLast = i === crumbs.length - 1;
      var body = isLast
        ? '<span class="current">' + c.label + '</span>'
        : (c.href ? '<a href="' + c.href + '">' + c.label + '</a>' : '<span>' + c.label + '</span>');
      return body + (isLast ? '' : '<span class="sep" aria-hidden="true">›</span>');
    }).join('');

    return (
      '<header class="topbar">' +
        '<nav class="crumbs" aria-label="面包屑">' + parts + '</nav>' +
        '<div class="topbar-spacer"></div>' +
        '<div class="top-search">' +
          '<span class="i i-search"></span>' +
          '<input type="search" placeholder="搜索 Agent、知识库、Prompt…" aria-label="全局搜索">' +
          '<kbd>Ctrl K</kbd>' +
        '</div>' +
        '<div class="top-actions">' +
          '<button class="icon-btn" type="button" data-toast="暂无新通知" aria-label="通知">' +
            '<span class="i i-bell i-20"></span><span class="dot" aria-hidden="true"></span>' +
          '</button>' +
          '<button class="icon-btn" type="button" data-toast="演示环境无需配置" aria-label="设置">' +
            '<span class="i i-gear i-20"></span>' +
          '</button>' +
          '<span class="top-divider" aria-hidden="true"></span>' +
          '<a class="user-chip" href="profile.html">' +
            '<span class="avatar" aria-hidden="true">AD</span>' +
            '<span><span class="user-chip-name">admin</span><br><span class="user-chip-role">超级管理员</span></span>' +
            '<span class="i i-chev-down i-14" style="color:var(--ink-400)"></span>' +
          '</a>' +
        '</div>' +
      '</header>'
    );
  }

  function init() {
    var shell = document.getElementById('shell');
    if (!shell) return;
    var activeKey = shell.dataset.active || 'dashboard';
    var crumbs = [];
    try {
      crumbs = JSON.parse(shell.dataset.crumbs || '[]');
    } catch (err) {
      crumbs = [];
    }
    shell.classList.add('shell');
    shell.innerHTML =
      buildSidebar(activeKey) +
      '<div class="workspace">' +
        buildTopbar(crumbs) +
        '<main class="page" id="page">' + shell.innerHTML + '</main>' +
      '</div>';

    document.getElementById('page').style.animation = 'page-in 300ms var(--ease) both';
  }

  window.CgShell = { init: init };
  document.addEventListener('DOMContentLoaded', init);
})();
