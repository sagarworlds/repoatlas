namespace App.Models;

public partial class User : BaseEntity
{
    public string Name { get; set; }

    public User(string name) : base()
    {
        Name = name;
    }

    public static User Create(string name)
    {
        return new User(name);
    }

    public override void Save()
    {
        this.Validate();
        base.Save();
    }
}
