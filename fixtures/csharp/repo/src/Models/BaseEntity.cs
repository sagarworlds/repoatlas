namespace App.Models
{
    public interface IEntity
    {
        void Save();
    }

    public class BaseEntity : IEntity
    {
        public BaseEntity() {}

        public virtual void Save()
        {
            Validate();
        }

        public void Validate() {}
    }
}
