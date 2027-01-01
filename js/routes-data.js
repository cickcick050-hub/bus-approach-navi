/**
 * バス停・系統・行き先マスターデータ
 * 対象：
 *  1. 野方駅北口（都営バス 王78 実データ / 関東バス・国際興業バス ODPTトークン連携＆デモ）
 *  2. 野方駅（南口・折返場 / 都営：野方駅南口）（都営バス 王78 実データ / 関東バス 中01・宿05・阿佐谷営業所）
 *  3. 野方駅入口（環七通り沿い）（関東バス・国際興業バス）
 *  4. 東名大和（小田急ハイウェイバス LIVE中継 / JR高速・羽田空港連絡）
 *  + ユーザーが任意追加できるカスタム停留所（都営バス / 関東バス / 神奈中バス / 小田急高速）
 */
(function (global) {
  'use strict';

  var OPERATORS = {
    toei: {
      id: 'toei',
      odptOperator: 'odpt.Operator:Toei',
      name: '都営バス',
      shortName: '都バス',
      color: '#15803d',
      badgeBg: '#dcfce7',
      badgeText: '#166534',
      requiresToken: false,
      officialUrl: 'https://tobus.jp/blsys/navi'
    },
    kanto: {
      id: 'kanto',
      odptOperator: 'odpt.Operator:KantoBus',
      name: '関東バス',
      shortName: '関東',
      color: '#dc2626',
      badgeBg: '#fee2e2',
      badgeText: '#991b1b',
      requiresToken: true,
      officialUrl: 'https://kanto-bus.bus-navigation.jp/'
    },
    kokusai: {
      id: 'kokusai',
      odptOperator: 'odpt.Operator:KokusaiKogyoBus',
      name: '国際興業バス',
      shortName: '国際興業',
      color: '#0d9488',
      badgeBg: '#ccfbf1',
      badgeText: '#115e59',
      requiresToken: true,
      officialUrl: 'https://5931bus.com/'
    },
    kanachu: {
      id: 'kanachu',
      odptOperator: 'odpt.Operator:Kanachu',
      name: '神奈川中央交通（神奈中バス）',
      shortName: '神奈中',
      color: '#ca8a04',
      badgeBg: '#fef9c3',
      badgeText: '#854d0e',
      requiresToken: true,
      officialUrl: 'https://real.kanachu.jp/',
      timetableUrl: 'https://www.kanachu.co.jp/dia/'
    },
    highway_jr: {
      id: 'highway_jr',
      name: 'JRハイウェイバス',
      shortName: 'JR高速',
      color: '#1d4ed8',
      badgeBg: '#dbeafe',
      badgeText: '#1e40af',
      requiresToken: false,
      officialUrl: 'https://www.kousokubus.net/'
    },
    highway_odakyu: {
      id: 'highway_odakyu',
      name: '小田急ハイウェイバス',
      shortName: '小田急高速',
      color: '#2563eb',
      badgeBg: '#dbeafe',
      badgeText: '#1e3a8a',
      requiresToken: false,
      officialUrl: 'http://www.webbus.jp/routelist_hakone.php'
    },
    airport_kanachu: {
      id: 'airport_kanachu',
      name: '神奈中・京急（空港連絡）',
      shortName: '空港バス',
      color: '#7c3aed',
      badgeBg: '#ede9fe',
      badgeText: '#5b21b6',
      requiresToken: false,
      officialUrl: 'https://www.kanachu.co.jp/bus/airport/atsugi_haneda.html'
    }
  };

  /**
   * バス停マスター（実際の公式停留所名称・発着系統に準拠）
   */
  var STOPS = [
    {
      id: 'nogata_kita',
      name: '野方駅北口',
      shortName: '野方駅北口',
      area: '東京都中野区（環七通り・北口側）',
      tag: '都営・関東・国際興業',
      type: 'urban',
      toeiPoleIds: [
        'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.1',
        'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.2'
      ],
      odptKeywords: ['野方駅北口'],
      lat: 35.7212,
      lng: 139.6539,
      destinations: [
        {
          id: 'shinjuku_w',
          label: '新宿駅西口・杉並車庫前 方面（王78）',
          shortLabel: '新宿駅西口',
          destKeywords: ['新宿', '杉並車庫'],
          poleNote: '都営 1番のりば（環七南行）',
          routes: [
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '新宿駅西口',
              via: '野方駅南口・高円寺駅入口・東高円寺駅前',
              poleNumber: '都営1番',
              toeiPatterns: [
                'odpt.BusroutePattern:Toei.Ou78.24101.2',
                'odpt.BusroutePattern:Toei.Ou78.24102.1'
              ],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.1',
              targetStopName: '野方駅北口'
            },
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '杉並車庫前',
              via: '野方駅南口・高円寺駅入口・新高円寺',
              poleNumber: '都営1番',
              toeiPatterns: ['odpt.BusroutePattern:Toei.Ou78.24103.2'],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.1',
              targetStopName: '野方駅北口'
            }
          ]
        },
        {
          id: 'oji_yamato',
          label: '王子駅前・大和町 方面（王78）',
          shortLabel: '王子駅前',
          destKeywords: ['王子', '大和町'],
          poleNote: '都営 2番のりば（環七北行）',
          routes: [
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '王子駅前',
              via: '豊玉中・羽沢・大和町',
              poleNumber: '都営2番',
              toeiPatterns: [
                'odpt.BusroutePattern:Toei.Ou78.24101.1',
                'odpt.BusroutePattern:Toei.Ou78.24103.1'
              ],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.2',
              targetStopName: '野方駅北口'
            },
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '大和町',
              via: '豊玉中・小茂根',
              poleNumber: '都営2番',
              toeiPatterns: ['odpt.BusroutePattern:Toei.Ou78.24104.1'],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationKitaguchi.1201.2',
              targetStopName: '野方駅北口'
            }
          ]
        },
        {
          id: 'koenji_kita',
          label: '高円寺駅北口 方面',
          shortLabel: '高円寺駅',
          destKeywords: ['高円寺'],
          poleNote: '関東・国際興業 南行のりば',
          routes: [
            {
              operator: 'kanto',
              routeCode: '赤31',
              destinationName: '高円寺駅北口',
              via: '野方駅入口・野方二丁目',
              poleNumber: '南行',
              kantoMatch: { route: '赤31', dest: ['高円寺'] },
              stopsBefore: ['羽沢', '豊玉北', '豊玉中二丁目', '豊玉中', '中野北郵便局', '野方駅北口'],
              avgHeadwayMin: 10,
              demoSeed: 21
            },
            {
              operator: 'kanto',
              routeCode: '高60',
              destinationName: '高円寺駅北口',
              via: '練馬駅発・野方駅入口経由',
              poleNumber: '南行',
              kantoMatch: { route: '高60', dest: ['高円寺'] },
              stopsBefore: ['練馬駅', '豊玉南', '学田公園', '豊玉中', '中野北郵便局', '野方駅北口'],
              avgHeadwayMin: 12,
              demoSeed: 22
            },
            {
              operator: 'kanto',
              routeCode: '高63',
              destinationName: '高円寺駅北口',
              via: '豊玉南住宅発・野方駅入口経由',
              poleNumber: '南行',
              kantoMatch: { route: '高63', dest: ['高円寺'] },
              stopsBefore: ['豊玉南住宅', '豊玉中', '中野北郵便局', '野方駅北口'],
              avgHeadwayMin: 20,
              demoSeed: 24
            },
            {
              operator: 'kanto',
              routeCode: '高70',
              destinationName: '高円寺駅北口',
              via: '丸山営業所発',
              poleNumber: '南行',
              kantoMatch: { route: '高70', dest: ['高円寺'] },
              stopsBefore: ['丸山営業所', '江古田四丁目', '沼袋駅入口', '中野北郵便局', '野方駅北口'],
              avgHeadwayMin: 18,
              demoSeed: 23
            }
          ]
        },
        {
          id: 'nerima_maruyama',
          label: '練馬駅・豊玉南住宅・丸山営業所 方面',
          shortLabel: '練馬・丸山',
          destKeywords: ['練馬', '豊玉南', '丸山'],
          poleNote: '関東 北行のりば',
          routes: [
            {
              operator: 'kanto',
              routeCode: '高60',
              destinationName: '練馬駅',
              via: '中野北郵便局・豊玉中',
              poleNumber: '北行',
              kantoMatch: { route: '高60', dest: ['練馬'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 12,
              demoSeed: 31
            },
            {
              operator: 'kanto',
              routeCode: '高63',
              destinationName: '豊玉南住宅',
              via: '中野北郵便局・豊玉中',
              poleNumber: '北行',
              kantoMatch: { route: '高63', dest: ['豊玉'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 20,
              demoSeed: 32
            },
            {
              operator: 'kanto',
              routeCode: '高70',
              destinationName: '丸山営業所',
              via: '中野北郵便局・江古田四丁目',
              poleNumber: '北行',
              kantoMatch: { route: '高70', dest: ['丸山'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 22,
              demoSeed: 33
            }
          ]
        },
        {
          id: 'akabane',
          label: '赤羽駅東口 方面（赤31）',
          shortLabel: '赤羽駅東口',
          destKeywords: ['赤羽'],
          poleNote: '関東・国際興業 北行のりば',
          routes: [
            {
              operator: 'kanto',
              routeCode: '赤31',
              destinationName: '赤羽駅東口',
              via: '豊玉中・大和町・東十条四丁目',
              poleNumber: '北行',
              kantoMatch: { route: '赤31', dest: ['赤羽'] },
              stopsBefore: ['高円寺駅北口', '座・高円寺前', '高円寺中学', '野方二丁目', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 12,
              demoSeed: 11
            },
            {
              operator: 'kokusai',
              routeCode: '赤31',
              destinationName: '赤羽駅東口',
              via: '共同運行（大和町経由）',
              poleNumber: '北行',
              kantoMatch: { route: '赤31', dest: ['赤羽'] },
              stopsBefore: ['高円寺駅北口', '座・高円寺前', '高円寺中学', '野方二丁目', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 15,
              demoSeed: 12
            }
          ]
        },
        {
          id: 'nakano_yachinari',
          label: '中野駅・八成小学校・井草一丁目 方面',
          shortLabel: '中野・八成小',
          destKeywords: ['中野', '八成', '井草'],
          poleNote: '関東 K01・K02',
          routes: [
            {
              operator: 'kanto',
              routeCode: 'K01',
              destinationName: '中野駅',
              via: '野方駅入口・新井交差点',
              poleNumber: '南行',
              kantoMatch: { route: 'K01', dest: ['中野'] },
              stopsBefore: ['八成小学校', '鷺宮四丁目', '野方消防署', '野方駅北口'],
              avgHeadwayMin: 25,
              demoSeed: 41
            },
            {
              operator: 'kanto',
              routeCode: 'K01',
              destinationName: '八成小学校',
              via: '野方消防署・鷺宮四丁目',
              poleNumber: '北行',
              kantoMatch: { route: 'K01', dest: ['八成'] },
              stopsBefore: ['中野駅', '新井交差点', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 25,
              demoSeed: 42
            },
            {
              operator: 'kanto',
              routeCode: 'K02',
              destinationName: '井草一丁目',
              via: '野方消防署・八成小学校',
              poleNumber: '北行',
              kantoMatch: { route: 'K02', dest: ['井草'] },
              stopsBefore: ['中野駅', '新井交差点', '野方駅入口', '野方駅北口'],
              avgHeadwayMin: 30,
              demoSeed: 43
            }
          ]
        }
      ]
    },
    {
      id: 'nogata_minami',
      name: '野方駅（南口）',
      shortName: '野方駅',
      area: '東京都中野区（関東：野方駅 / 都営：野方駅南口）',
      tag: '関東(野方駅)・都営(南口)',
      type: 'urban',
      toeiPoleIds: [
        'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.1',
        'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.2'
      ],
      odptKeywords: ['野方駅'],
      lat: 35.7192,
      lng: 139.6531,
      destinations: [
        {
          id: 'nakano_minami',
          label: '中野駅 方面（関東 中01）',
          shortLabel: '中野駅',
          destKeywords: ['中野'],
          poleNote: '関東バス「野方駅」のりば',
          routes: [
            {
              operator: 'kanto',
              routeCode: '中01',
              destinationName: '中野駅',
              via: '平和の森小学校・新井小学校',
              poleNumber: '関東 野方駅',
              kantoMatch: { route: '中01', dest: ['中野'] },
              stopsBefore: ['（始発・野方駅折返場）', '野方駅'],
              avgHeadwayMin: 8,
              demoSeed: 52
            }
          ]
        },
        {
          id: 'shinjuku_w',
          label: '新宿駅西口・杉並車庫前 方面',
          shortLabel: '新宿駅西口',
          destKeywords: ['新宿', '杉並車庫'],
          poleNote: '関東「野方駅」宿05 / 都営「野方駅南口」王78',
          routes: [
            {
              operator: 'kanto',
              routeCode: '宿05',
              destinationName: '新宿駅西口',
              via: '中野駅・東中野二丁目・小滝橋',
              poleNumber: '関東 野方駅',
              kantoMatch: { route: '宿05', dest: ['新宿'] },
              stopsBefore: ['（始発・野方駅折返場）', '野方駅'],
              avgHeadwayMin: 12,
              demoSeed: 51
            },
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '新宿駅西口',
              via: '環七「野方駅南口」・高円寺駅入口・東高円寺駅前',
              poleNumber: '都営南口1番',
              toeiPatterns: [
                'odpt.BusroutePattern:Toei.Ou78.24101.2',
                'odpt.BusroutePattern:Toei.Ou78.24102.1'
              ],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.1',
              targetStopName: '野方駅南口'
            },
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '杉並車庫前',
              via: '環七「野方駅南口」・高円寺駅入口',
              poleNumber: '都営南口1番',
              toeiPatterns: ['odpt.BusroutePattern:Toei.Ou78.24103.2'],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.1',
              targetStopName: '野方駅南口'
            }
          ]
        },
        {
          id: 'asagaya_shako',
          label: '阿佐谷営業所 方面（関東 入庫便）',
          shortLabel: '阿佐谷営業所',
          destKeywords: ['阿佐谷', '阿佐ヶ谷'],
          poleNote: '関東バス「野方駅」のりば',
          routes: [
            {
              operator: 'kanto',
              routeCode: '入庫',
              destinationName: '阿佐谷営業所',
              via: '大場通り・野方二丁目経由',
              poleNumber: '関東 野方駅',
              kantoMatch: { route: '', dest: ['阿佐谷', '阿佐ヶ谷'] },
              stopsBefore: ['中野駅', '平和の森小学校', '野方駅'],
              avgHeadwayMin: 20,
              demoSeed: 53
            }
          ]
        },
        {
          id: 'oji_yamato',
          label: '王子駅前・大和町 方面（都営 王78）',
          shortLabel: '王子駅前',
          destKeywords: ['王子', '大和町'],
          poleNote: '都営「野方駅南口」2番のりば（環七北行）',
          routes: [
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '王子駅前',
              via: '野方駅北口・豊玉中・大和町',
              poleNumber: '都営南口2番',
              toeiPatterns: [
                'odpt.BusroutePattern:Toei.Ou78.24101.1',
                'odpt.BusroutePattern:Toei.Ou78.24103.1'
              ],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.2',
              targetStopName: '野方駅南口'
            },
            {
              operator: 'toei',
              routeCode: '王78',
              destinationName: '大和町',
              via: '野方駅北口・豊玉中',
              poleNumber: '都営南口2番',
              toeiPatterns: ['odpt.BusroutePattern:Toei.Ou78.24104.1'],
              toeiPoleId: 'odpt.BusstopPole:Toei.NogataStationMinamiguchi.1202.2',
              targetStopName: '野方駅南口'
            }
          ]
        }
      ]
    },
    {
      id: 'nogata_iriguchi',
      name: '野方駅入口',
      shortName: '野方駅入口',
      area: '東京都中野区大和町（環七通り沿い）',
      tag: '関東バス・国際興業バス',
      type: 'urban',
      toeiPoleIds: [],
      odptKeywords: ['野方駅入口'],
      lat: 35.7176,
      lng: 139.6542,
      destinations: [
        {
          id: 'koenji_kita',
          label: '高円寺駅北口 方面',
          shortLabel: '高円寺駅',
          destKeywords: ['高円寺'],
          poleNote: '2番のりば（環七南行）',
          routes: [
            {
              operator: 'kanto',
              routeCode: '赤31',
              destinationName: '高円寺駅北口',
              via: '野方二丁目・高円寺中学',
              poleNumber: '2番',
              kantoMatch: { route: '赤31', dest: ['高円寺'] },
              stopsBefore: ['豊玉北', '豊玉中', '中野北郵便局', '野方駅北口', '野方駅入口'],
              avgHeadwayMin: 10,
              demoSeed: 61
            },
            {
              operator: 'kanto',
              routeCode: '高60',
              destinationName: '高円寺駅北口',
              via: '練馬駅発・野方二丁目経由',
              poleNumber: '2番',
              kantoMatch: { route: '高60', dest: ['高円寺'] },
              stopsBefore: ['練馬駅', '豊玉南', '豊玉中', '中野北郵便局', '野方駅北口', '野方駅入口'],
              avgHeadwayMin: 12,
              demoSeed: 62
            },
            {
              operator: 'kanto',
              routeCode: '高63',
              destinationName: '高円寺駅北口',
              via: '豊玉南住宅発・野方二丁目経由',
              poleNumber: '2番',
              kantoMatch: { route: '高63', dest: ['高円寺'] },
              stopsBefore: ['豊玉南住宅', '豊玉中', '中野北郵便局', '野方駅北口', '野方駅入口'],
              avgHeadwayMin: 20,
              demoSeed: 69
            },
            {
              operator: 'kanto',
              routeCode: '高70',
              destinationName: '高円寺駅北口',
              via: '丸山営業所発',
              poleNumber: '2番',
              kantoMatch: { route: '高70', dest: ['高円寺'] },
              stopsBefore: ['丸山営業所', '江古田四丁目', '中野北郵便局', '野方駅北口', '野方駅入口'],
              avgHeadwayMin: 18,
              demoSeed: 63
            }
          ]
        },
        {
          id: 'akabane',
          label: '赤羽駅東口 方面（赤31）',
          shortLabel: '赤羽駅東口',
          destKeywords: ['赤羽'],
          poleNote: '1番のりば（環七北行）',
          routes: [
            {
              operator: 'kanto',
              routeCode: '赤31',
              destinationName: '赤羽駅東口',
              via: '野方駅北口・大和町・東十条四丁目',
              poleNumber: '1番',
              kantoMatch: { route: '赤31', dest: ['赤羽'] },
              stopsBefore: ['高円寺駅北口', '座・高円寺前', '高円寺中学', '野方二丁目', '野方駅入口'],
              avgHeadwayMin: 12,
              demoSeed: 64
            },
            {
              operator: 'kokusai',
              routeCode: '赤31',
              destinationName: '赤羽駅東口',
              via: '共同運行（大和町経由）',
              poleNumber: '1番',
              kantoMatch: { route: '赤31', dest: ['赤羽'] },
              stopsBefore: ['高円寺駅北口', '座・高円寺前', '高円寺中学', '野方二丁目', '野方駅入口'],
              avgHeadwayMin: 15,
              demoSeed: 65
            }
          ]
        },
        {
          id: 'nerima_maruyama',
          label: '練馬駅・豊玉南住宅・丸山営業所 方面',
          shortLabel: '練馬・丸山',
          destKeywords: ['練馬', '豊玉南', '丸山'],
          poleNote: '1番のりば（環七北行）',
          routes: [
            {
              operator: 'kanto',
              routeCode: '高60',
              destinationName: '練馬駅',
              via: '野方駅北口・豊玉中',
              poleNumber: '1番',
              kantoMatch: { route: '高60', dest: ['練馬'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口'],
              avgHeadwayMin: 12,
              demoSeed: 66
            },
            {
              operator: 'kanto',
              routeCode: '高63',
              destinationName: '豊玉南住宅',
              via: '野方駅北口・中野北郵便局',
              poleNumber: '1番',
              kantoMatch: { route: '高63', dest: ['豊玉'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口'],
              avgHeadwayMin: 20,
              demoSeed: 68
            },
            {
              operator: 'kanto',
              routeCode: '高70',
              destinationName: '丸山営業所',
              via: '野方駅北口・江古田四丁目',
              poleNumber: '1番',
              kantoMatch: { route: '高70', dest: ['丸山'] },
              stopsBefore: ['高円寺駅北口', '高円寺中学', '野方二丁目', '野方駅入口'],
              avgHeadwayMin: 22,
              demoSeed: 67
            }
          ]
        },
        {
          id: 'nakano_yachinari',
          label: '中野駅・八成小学校・井草一丁目 方面',
          shortLabel: '中野・八成小',
          destKeywords: ['中野', '八成', '井草'],
          poleNote: 'K01・K02 系統',
          routes: [
            {
              operator: 'kanto',
              routeCode: 'K01',
              destinationName: '中野駅',
              via: '新井交差点経由',
              poleNumber: '2番',
              kantoMatch: { route: 'K01', dest: ['中野'] },
              stopsBefore: ['八成小学校', '野方消防署', '野方駅北口', '野方駅入口'],
              avgHeadwayMin: 25,
              demoSeed: 70
            },
            {
              operator: 'kanto',
              routeCode: 'K01',
              destinationName: '八成小学校',
              via: '野方駅北口・野方消防署',
              poleNumber: '1番',
              kantoMatch: { route: 'K01', dest: ['八成'] },
              stopsBefore: ['中野駅', '新井交差点', '野方駅入口'],
              avgHeadwayMin: 25,
              demoSeed: 71
            },
            {
              operator: 'kanto',
              routeCode: 'K02',
              destinationName: '井草一丁目',
              via: '野方駅北口・八成小学校',
              poleNumber: '1番',
              kantoMatch: { route: 'K02', dest: ['井草'] },
              stopsBefore: ['中野駅', '新井交差点', '野方駅入口'],
              avgHeadwayMin: 30,
              demoSeed: 72
            }
          ]
        }
      ]
    },
    {
      id: 'tomei_yamato',
      name: '東名大和',
      shortName: '東名大和',
      area: '神奈川県大和市（東名高速道路 バスストップ）',
      tag: '高速バス・空港連絡バス',
      type: 'highway',
      lat: 35.4856,
      lng: 139.4619,
      officialLinks: [
        {
          title: '小田急ハイウェイバス バス位置情報（webbus.jp）',
          desc: '箱根線（東名大和経由）の公式リアルタイム位置・満空情報',
          url: 'http://www.webbus.jp/routelist_hakone.php',
          badge: '小田急公式'
        },
        {
          title: 'ハイウェイバスドットコム（予約・運行情報）',
          desc: '新宿〜御殿場・箱根線の運行状況・空席予約',
          url: 'https://www.highwaybus.com/',
          badge: '小田急高速'
        },
        {
          title: '高速バスネット（JR東名ハイウェイバス）',
          desc: '東京駅〜静岡・浜松・名古屋線の運行・遅延案内',
          url: 'https://www.kousokubus.net/',
          badge: 'JRバス'
        },
        {
          title: '神奈川中央交通（本厚木・東名大和〜羽田空港）',
          desc: '羽田空港リムジンバス 時刻表・運行情報',
          url: 'https://www.kanachu.co.jp/bus/airport/atsugi_haneda.html',
          badge: '空港連絡'
        },
        {
          title: 'iHighway（NEXCO中日本 東名渋滞情報）',
          desc: '大和トンネル付近のリアルタイム渋滞・事故チェック',
          url: 'https://ihighway.jp/pcsite/map/?area=area04',
          badge: '渋滞確認'
        }
      ],
      destinations: [
        {
          id: 'tokyo_shinjuku_up',
          label: '東京駅・バスタ新宿 方面（上り）',
          shortLabel: '東京・新宿(上り)',
          poleNote: '上り線のりば（東京方面）',
          routes: [
            {
              operator: 'highway_odakyu',
              routeCode: '小田急高速',
              odakyuDirection: 'up',
              destinationName: 'バスタ新宿（新宿駅）',
              via: '東名向ヶ丘・池尻大橋',
              poleNumber: '上り',
              estimatedDuration: '約50〜65分（大和トンネル渋滞時注意）',
              sampleTimes: ['06:55', '07:25', '07:55', '08:25', '08:55', '09:30', '10:05', '10:40', '11:20', '12:00', '12:40', '13:20', '14:00', '14:40', '15:20', '16:00', '16:35', '17:10', '17:45', '18:20', '19:00', '19:40', '20:20', '21:05', '21:50'],
              liveLink: 'http://www.webbus.jp/routelist_hakone.php'
            },
            {
              operator: 'highway_jr',
              routeCode: '東名ライナー',
              destinationName: '東京駅（日本橋口）',
              via: '東名江田・霞が関',
              poleNumber: '上り',
              estimatedDuration: '約60〜80分',
              sampleTimes: ['07:12', '07:48', '08:30', '09:15', '10:00', '10:50', '11:40', '12:30', '13:15', '14:05', '14:55', '15:45', '16:30', '17:20', '18:10', '19:00', '19:50', '20:40', '21:30', '22:15'],
              liveLink: 'https://www.kousokubus.net/'
            }
          ]
        },
        {
          id: 'haneda_airport',
          label: '羽田空港 方面（空港リムジン）',
          shortLabel: '羽田空港',
          poleNote: '上り線のりば（予約制便あり）',
          routes: [
            {
              operator: 'airport_kanachu',
              routeCode: '羽田空港線',
              destinationName: '羽田空港（第2・第1・第3T）',
              via: '本厚木駅発・東名大和経由（直行）',
              poleNumber: '上り',
              estimatedDuration: '約60〜75分（午前便は事前予約推奨）',
              sampleTimes: ['05:25', '06:00', '06:35', '07:15', '08:05', '09:05', '10:15', '11:25', '12:45', '14:05', '15:25', '16:45', '18:05', '19:15'],
              liveLink: 'https://www.kanachu.co.jp/bus/airport/atsugi_haneda.html'
            }
          ]
        },
        {
          id: 'gotemba_hakone_down',
          label: '御殿場・箱根 方面（下り）',
          shortLabel: '御殿場・箱根(下り)',
          poleNote: '下り線のりば（名古屋方面）',
          routes: [
            {
              operator: 'highway_odakyu',
              routeCode: '小田急高速',
              odakyuDirection: 'down',
              destinationName: '御殿場駅・箱根桃源台',
              via: '東名厚木・東名足柄・御殿場IC',
              poleNumber: '下り',
              estimatedDuration: '御殿場まで約60分 / 桃源台まで約95分',
              sampleTimes: ['07:15', '07:45', '08:15', '08:50', '09:25', '10:00', '10:40', '11:20', '12:00', '12:45', '13:30', '14:15', '15:00', '15:45', '16:30', '17:15', '18:00', '18:45', '19:35', '20:25', '21:15'],
              liveLink: 'http://www.webbus.jp/routelist_hakone.php'
            }
          ]
        },
        {
          id: 'shizuoka_nagoya_down',
          label: '静岡・浜松・名古屋 方面（下り）',
          shortLabel: '静岡・名古屋(下り)',
          poleNote: '下り線のりば（JR東名ハイウェイバス）',
          routes: [
            {
              operator: 'highway_jr',
              routeCode: '東名急行/特急',
              destinationName: '静岡駅・浜松駅・名古屋駅',
              via: '東名秦野・東名御殿場・東名富士',
              poleNumber: '下り',
              estimatedDuration: '静岡まで約2時間15分',
              sampleTimes: ['07:35', '08:25', '09:20', '10:20', '11:20', '12:20', '13:20', '14:20', '15:20', '16:20', '17:20', '18:20', '19:20', '20:20', '21:20'],
              liveLink: 'https://www.kousokubus.net/'
            }
          ]
        }
      ]
    }
  ];

  // デフォルトお気に入り
  var DEFAULT_FAVORITES = [
    { stopId: 'nogata_kita', destId: 'shinjuku_w', label: '野方駅北口 → 新宿駅西口' },
    { stopId: 'nogata_minami', destId: 'nakano_minami', label: '野方駅 → 中野駅' },
    { stopId: 'nogata_iriguchi', destId: 'koenji_kita', label: '野方駅入口 → 高円寺駅' },
    { stopId: 'tomei_yamato', destId: 'tokyo_shinjuku_up', label: '東名大和 → 東京・新宿' }
  ];

  // 小田急ハイウェイバス（箱根線・東名高速）で任意追加できる主要停留所一覧
  var ODAKYU_HIGHWAY_STOPS = [
    { name: 'バスタ新宿', area: '東京都渋谷区（上り終点・下り始発）' },
    { name: '池尻大橋', area: '東京都世田谷区（首都高3号線）' },
    { name: '東名向ヶ丘', area: '神奈川県川崎市宮前区' },
    { name: '東名江田', area: '神奈川県横浜市青葉区' },
    { name: '東名大和', area: '神奈川県大和市' },
    { name: '東名綾瀬', area: '神奈川県綾瀬市' },
    { name: '東名厚木', area: '神奈川県厚木市' },
    { name: '東名伊勢原', area: '神奈川県伊勢原市' },
    { name: '東名秦野', area: '神奈川県秦野市' },
    { name: '東名大井', area: '神奈川県足柄上郡大井町' },
    { name: '東名松田', area: '神奈川県足柄上郡松田町' },
    { name: '東名山北', area: '神奈川県足柄上郡山北町' },
    { name: '東名小山', area: '静岡県駿東郡小山町' },
    { name: '東名足柄', area: '静岡県御殿場市' },
    { name: '東名御殿場', area: '静岡県御殿場市' },
    { name: '御殿場駅', area: '静岡県御殿場市' },
    { name: '箱根桃源台', area: '神奈川県足柄下郡箱根町' }
  ];

  // 神奈中バス（神奈川中央交通）主要停留所プリセット（大和市・東名大和周辺＋県内主要ターミナル）
  var KANACHU_PRESET_STOPS = [
    { name: '大和駅', kana: 'やまとえき', area: '神奈川県大和市（小田急・相鉄）' },
    { name: '大和駅西口', kana: 'やまとえきにしぐち', area: '神奈川県大和市' },
    { name: '鶴間駅', kana: 'つるまえき', area: '神奈川県大和市' },
    { name: '鶴間駅東口', kana: 'つるまえきひがしぐち', area: '神奈川県大和市（市役所・オークシティ方面）' },
    { name: '南林間駅', kana: 'みなみりんかんえき', area: '神奈川県大和市' },
    { name: '中央林間駅', kana: 'ちゅうおうりんかんえき', area: '神奈川県大和市' },
    { name: '高座渋谷駅', kana: 'こうざしぶやえき', area: '神奈川県大和市' },
    { name: '桜ヶ丘駅', kana: 'さくらがおかえき', area: '神奈川県大和市' },
    { name: '相模大塚駅', kana: 'さがみおおつかえき', area: '神奈川県大和市' },
    { name: '上草柳', kana: 'かみそうやぎ', area: '神奈川県大和市（東名大和バス停最寄り）' },
    { name: '大和市役所', kana: 'やまとしやくしょ', area: '神奈川県大和市' },
    { name: 'イオンモール大和', kana: 'いおんもーるやまと', area: '神奈川県大和市' },
    { name: '本厚木駅', kana: 'ほんあつぎえき', area: '神奈川県厚木市' },
    { name: '厚木バスセンター', kana: 'あつぎばすせんたー', area: '神奈川県厚木市' },
    { name: '海老名駅', kana: 'えびなえき', area: '神奈川県海老名市' },
    { name: '町田バスセンター', kana: 'まちだばすせんたー', area: '東京都町田市' },
    { name: '相模大野駅北口', kana: 'さがみおおのえききたぐち', area: '神奈川県相模原市南区' },
    { name: '小田急相模原駅', kana: 'おだきゅうさがみはらえき', area: '神奈川県相模原市南区' },
    { name: '相模原駅南口', kana: 'さがみはらえきみなみぐち', area: '神奈川県相模原市中央区' },
    { name: '橋本駅北口', kana: 'はしもとえききたぐち', area: '神奈川県相模原市緑区' },
    { name: '瀬谷駅', kana: 'せやえき', area: '神奈川県横浜市瀬谷区' },
    { name: '三ツ境駅', kana: 'みつきょうえき', area: '神奈川県横浜市瀬谷区' },
    { name: '立場ターミナル', kana: 'たてばたーみなる', area: '神奈川県横浜市泉区' },
    { name: '戸塚バスセンター', kana: 'とつかばすせんたー', area: '神奈川県横浜市戸塚区' },
    { name: '藤沢駅北口', kana: 'ふじさわえききたぐち', area: '神奈川県藤沢市' },
    { name: '湘南台駅西口', kana: 'しょうなんだいえきにしぐち', area: '神奈川県藤沢市' },
    { name: '辻堂駅北口', kana: 'つじどうえききたぐち', area: '神奈川県藤沢市' },
    { name: '茅ヶ崎駅', kana: 'ちがさきえき', area: '神奈川県茅ヶ崎市' },
    { name: '平塚駅北口', kana: 'ひらつかえききたぐち', area: '神奈川県平塚市' },
    { name: '伊勢原駅北口', kana: 'いせはらえききたぐち', area: '神奈川県伊勢原市' }
  ];

  var STORAGE_CUSTOM_STOPS_KEY = 'bus_approach_custom_stops_v1';

  function loadCustomStops() {
    try {
      var raw = localStorage.getItem(STORAGE_CUSTOM_STOPS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveCustomStops(list) {
    try {
      localStorage.setItem(STORAGE_CUSTOM_STOPS_KEY, JSON.stringify(list || []));
    } catch (e) {}
  }

  function getAllStops() {
    return STOPS.concat(loadCustomStops());
  }

  function addCustomStop(stopObj) {
    var list = loadCustomStops();
    var exists = list.some(function (s) { return s.id === stopObj.id; }) ||
      STOPS.some(function (s) { return s.id === stopObj.id; });
    if (!exists) {
      list.push(stopObj);
      saveCustomStops(list);
    }
    return stopObj;
  }

  function removeCustomStop(stopId) {
    var list = loadCustomStops().filter(function (s) { return s.id !== stopId; });
    saveCustomStops(list);
  }

  global.BusRoutesData = {
    OPERATORS: OPERATORS,
    STOPS: STOPS,
    ODAKYU_HIGHWAY_STOPS: ODAKYU_HIGHWAY_STOPS,
    KANACHU_PRESET_STOPS: KANACHU_PRESET_STOPS,
    DEFAULT_FAVORITES: DEFAULT_FAVORITES,
    getAllStops: getAllStops,
    loadCustomStops: loadCustomStops,
    addCustomStop: addCustomStop,
    removeCustomStop: removeCustomStop,
    getStopById: function (id) {
      var all = getAllStops();
      for (var i = 0; i < all.length; i++) {
        if (all[i].id === id) return all[i];
      }
      return all[0];
    }
  };
})(window);
