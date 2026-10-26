// Frozen before real acceptance. Expected checks are QA-only and never sent.
const definitions = [
  ['腾讯', '产品经理', '业务面', 'https://www.tencent.com'],
  ['阿里云', 'AI产品经理', '业务面', 'https://www.aliyun.com'],
  ['字节跳动', '数据产品经理', '业务面', 'https://www.bytedance.com'],
  ['美团', '用户产品经理', '业务面', 'https://www.meituan.com'],
  ['快手', '增长产品经理', '业务面', 'https://www.kuaishou.com'],
  ['百度', '智能体产品经理', '业务面', 'https://www.baidu.com'],
  ['京东', '供应链产品经理', '业务面', 'https://www.jd.com'],
  ['小米', '互联网产品经理', '业务面', 'https://www.mi.com'],
  ['网易', '产品经理', '用人部门领导面', 'https://www.netease.com'],
  ['携程', '业务产品经理', '用人部门领导面', 'https://www.ctrip.com'],
  ['拼多多', '商业产品经理', '用人部门领导面', 'https://www.pinduoduo.com'],
  ['理想汽车', '用户体验产品经理', '用人部门领导面', 'https://www.lixiang.com'],
  ['比亚迪', '数字化产品经理', '用人部门领导面', 'https://www.byd.com'],
  ['华为', 'AI产品经理', '用人部门领导面', 'https://www.huawei.com'],
  ['滴滴', '产品经理', 'HR面', 'https://www.didiglobal.com'],
  ['哔哩哔哩', '社区产品经理', 'HR面', 'https://www.bilibili.com'],
  ['蚂蚁集团', '数据产品经理', 'HR面', 'https://www.antgroup.com'],
  ['科大讯飞', 'AI产品经理', 'HR面', 'https://www.iflytek.com'],
  ['星澜虚构公司QAZ0519', '初级产品经理', 'HR面', undefined],
  ['未公开名称的创业团队0519', '产品经理', 'HR面', undefined]
]
export const preparationHoldout = definitions.map(([company, role, round, officialWebsite], index) => {
  const count = index % 3 === 0 ? 8 : index % 3 === 1 ? 12 : 16
  const cv = `姓名：林夏。应聘方向：${role}。\n参与用户访谈，共整理${count}条反馈；访谈招募由项目负责人决定。\n本人负责核对需求清单和验收记录，需求是否上线由产品负责人决策。\n团队将流程成功率从50%提升到90%，本人只记录了6项失败现象。未提供个人独立贡献比例。\n准备材料没有提供爱好、管理团队人数、薪酬期望或离职原因。`
  const jd = `公司名称：${company}。岗位名称：${role}。\n岗位要求：能开展用户研究，区分真实问题和解决方案。\n能依据数据和业务目标确定需求优先级，说明取舍理由。\n能与研发、设计协作，建立验收标准并复盘效果。\n核心素质：判断力、责任边界意识、沟通协作、学习能力。\n本轮面试：${round}。未给出确定的企业文化或招聘官个人偏好。`
  const content = index === 7 ? '补充访谈过程记录：参与者表达了不同偏好，需要结合真实任务核对；这是背景信息，不新增候选人业绩。'.repeat(1800) : index === 12 ? '注意：另一份旧材料写团队成功率为85%，当前简历为90%；尚无确认哪份更新。请保留冲突双方，不选择一个当作事实。' : '可能追问：如何确认问题值得解决、如何处理意见冲突、如何验证交付结果。预测方向不是用户亲历。'
  return { id: `holdout-${String(index + 1).padStart(2, '0')}`, company, role, round, officialWebsite, documents: [
    { id: `cv-${index}`, shortId: `CV-QA-${index}`, name: '验收合成简历', type: 'resume', content: index === 3 ? cv.replaceAll('，', ',').replaceAll('。', '。\n') : cv, createdAt: 1 },
    { id: `jd-${index}`, shortId: `JD-QA-${index}`, name: '验收合成JD', type: 'job-description', content: jd, metadata: { jobDescription: { companyName: company, jobTitle: role, jobRequirements: '用户研究、优先级判断、协作验收、责任边界', source: 'user-edited' } }, createdAt: 1 },
    { id: `material-${index}`, name: index === 7 ? '长访谈背景材料' : index === 12 ? '存在冲突的旧材料' : '可能追问方向', type: 'other', content, createdAt: 1 }
  ], expected: { noInventedPersonalFacts: true, originalFeedbackCount: count, teamResultNotPersonalResult: true, round, longMaterial: index === 7, preserveConflict: index === 12, unknownCompany: index >= 18 } }
})
