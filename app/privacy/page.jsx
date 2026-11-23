import { PageLayout } from '../../components/app/PageLayout';

export const metadata = { title: 'Обработка персональных данных — CityEye' };

const SECTIONS = [
  [
    'Какие данные мы получаем',
    'Фото проблемы, место на карте, адрес и текст обращения. Имя, телефон и адрес электронной почты мы не запрашиваем. Если они случайно попали в текст, телефоны, почта и ИИН вырезаются автоматически ещё до сохранения.',
  ],
  [
    'Зачем',
    'Чтобы передать проблему ответственной службе акимата, проследить срок её решения и показать жителям ход работы. Похожие обращения рядом объединяются в одну проблему.',
  ],
  [
    'Кто видит',
    'Текст обращения, фото и точный адрес видят только сотрудники акимата и служб, которые работают с обращениями. На публичной карте и в ленте показываются тема, район, срок, статус и результат, без текста и фото жителя.',
  ],
  [
    'Сколько храним',
    'Обращения хранятся на время пилотного проекта и для отчёта по его итогам. Срок хранения после пилота определяет акимат.',
  ],
  [
    'Ваши права',
    'Вы можете отозвать согласие и попросить удалить ваше обращение. Для этого обратитесь в акимат или напишите на адрес, указанный ниже.',
  ],
];

/**
 * How residents' personal data are processed, linked from the appeal form.
 * A draft: the text is to be approved by the customer's lawyer before the pilot.
 */
export default function PrivacyPage() {
  return (
    <PageLayout maxWidth="max-w-[760px]">
      <h1 className="text-[28px] font-semibold text-city-text">Обработка персональных данных</h1>
      <p className="mt-2 text-[14px] text-city-muted">
        В соответствии с Законом Республики Казахстан «О персональных данных и их защите».
      </p>
      <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
        Проект текста. До запуска пилота его согласует юрист акимата.
      </p>
      <div className="mt-6 flex flex-col gap-5">
        {SECTIONS.map(([title, text]) => (
          <section key={title}>
            <h2 className="text-[17px] font-semibold text-city-text">{title}</h2>
            <p className="mt-1 text-[15px] leading-7 text-city-text">{text}</p>
          </section>
        ))}
        <section>
          <h2 className="text-[17px] font-semibold text-city-text">Контакты</h2>
          <p className="mt-1 text-[15px] leading-7 text-city-text">
            Оператор данных и адрес для обращений будут указаны после согласования с акиматом.
          </p>
        </section>
      </div>
    </PageLayout>
  );
}
